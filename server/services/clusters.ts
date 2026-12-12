// Grouping papers by how alike they are, from Semantic Scholar's SPECTER2
// embeddings: one vector per paper, made from its title and abstract by a
// model trained on which papers cite which. Papers on like subjects have
// vectors that point the same way.
//
// Everything here is arithmetic on those vectors and is done in this server:
// Semantic Scholar supplies the vectors, not the groups. Nothing is random, so
// the same papers always give the same groups.
import { normalizeText } from "./references.js";

/** The vector scaled to length one, or null when it is empty or all zeros. */
export function unit(vector: ArrayLike<number> | null | undefined): Float64Array | null {
  if (!vector || vector.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < vector.length; i++) sum += vector[i] * vector[i];
  if (!(sum > 0) || !Number.isFinite(sum)) return null;
  const norm = Math.sqrt(sum);
  const out = new Float64Array(vector.length);
  for (let i = 0; i < vector.length; i++) out[i] = vector[i] / norm;
  return out;
}

/** How alike two unit vectors are: 1 the same direction, 0 unrelated. */
export function cosine(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

/** The dot product of every pair of vectors, as an n-by-n table in one array. */
export function dotTable(vectors: Float64Array[]): Float64Array {
  const n = vectors.length;
  const table = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    table[i * n + i] = cosine(vectors[i], vectors[i]);
    for (let j = i + 1; j < n; j++) {
      const s = cosine(vectors[i], vectors[j]);
      table[i * n + j] = s;
      table[j * n + i] = s;
    }
  }
  return table;
}

/** Squared distances between unit vectors, from their dot products. */
export function squaredDistances(dots: Float64Array): Float64Array {
  const out = new Float64Array(dots.length);
  for (let i = 0; i < dots.length; i++) out[i] = Math.max(0, 2 - 2 * dots[i]);
  return out;
}

/**
 * Ward's method: start with every paper on its own and keep joining the two
 * groups whose union stays tightest. Returns the grouping at every size from
 * `most` groups down to one: cuts[k] gives each paper's group, 0 to k-1.
 */
export function wardCuts(squared: Float64Array, n: number, most: number): Int32Array[] {
  const d = Float64Array.from(squared);
  const size = new Int32Array(n).fill(1);
  const active = new Uint8Array(n).fill(1);
  const group = Int32Array.from({ length: n }, (_, i) => i);
  const cuts: Int32Array[] = [];
  const snapshot = (): Int32Array => {
    const names = new Map<number, number>();
    return Int32Array.from(group, g => {
      if (!names.has(g)) names.set(g, names.size);
      return names.get(g)!;
    });
  };
  let count = n;
  if (count <= most) cuts[count] = snapshot();
  while (count > 1) {
    let a = -1;
    let b = -1;
    let least = Infinity;
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      for (let j = i + 1; j < n; j++) {
        if (active[j] && d[i * n + j] < least) {
          least = d[i * n + j];
          a = i;
          b = j;
        }
      }
    }
    // Lance and Williams's rule for the distance from the joined group to each other one
    for (let k = 0; k < n; k++) {
      if (!active[k] || k === a || k === b) continue;
      const joined = ((size[a] + size[k]) * d[a * n + k] + (size[b] + size[k]) * d[b * n + k] - size[k] * least) / (size[a] + size[b] + size[k]);
      d[a * n + k] = joined;
      d[k * n + a] = joined;
    }
    size[a] += size[b];
    active[b] = 0;
    for (let i = 0; i < n; i++) if (group[i] === b) group[i] = a;
    count--;
    if (count <= most) cuts[count] = snapshot();
  }
  return cuts;
}

/**
 * The silhouette of a grouping, from -1 to 1: how much nearer each paper is to
 * its own group than to the next nearest one, averaged over the papers. Near 0
 * the groups run into each other.
 */
export function silhouette(squared: Float64Array, n: number, labels: Int32Array, k: number): number {
  if (k < 2 || n <= k) return 0;
  const sizes = new Int32Array(k);
  for (const l of labels) sizes[l]++;
  const sums = new Float64Array(k);
  let total = 0;
  for (let i = 0; i < n; i++) {
    sums.fill(0);
    for (let j = 0; j < n; j++) if (j !== i) sums[labels[j]] += Math.sqrt(squared[i * n + j]);
    const own = labels[i];
    if (sizes[own] < 2) continue; // a paper alone in its group counts as 0
    const within = sums[own] / (sizes[own] - 1);
    let nearest = Infinity;
    for (let c = 0; c < k; c++) if (c !== own && sizes[c] > 0) nearest = Math.min(nearest, sums[c] / sizes[c]);
    const larger = Math.max(within, nearest);
    if (larger > 0) total += (nearest - within) / larger;
  }
  return total / n;
}

export interface Grouping {
  /** Each paper's group, 0 to count-1, the largest group first */
  labels: Int32Array;
  count: number;
  /** The silhouette of this grouping */
  separation: number;
  /** The silhouette at each number of groups that was tried */
  tried: { groups: number; separation: number }[];
}

/** Fewest papers worth dividing: below this they come back as one group */
export const MIN_TO_GROUP = 8;
/** Most groups the papers can be divided into when a number is asked for */
export const MAX_GROUPS = 12;
/** Most groups when the number is chosen here */
const MAX_CHOSEN = 10;
/** When choosing, a finer grouping is preferred if its silhouette is within this share of the best */
const NEAR_BEST = 0.9;
/**
 * With this many papers or more, the number chosen is at least three. The best
 * split in two usually sets one outlying cluster against everything else, which
 * says little about what the rest is made of.
 */
const ENOUGH_FOR_THREE = 24;

/**
 * The most groups worth trying for this many papers: about the square root of
 * half their number, so that 30 papers make up to 4 groups and 200 up to 10.
 */
export function mostGroupsFor(n: number): number {
  return Math.max(2, Math.min(MAX_CHOSEN, Math.round(Math.sqrt(n / 2))));
}

/** Numbers groups by size, the largest first; equal sizes keep the order in which their first paper appears. */
function bySize(labels: Int32Array, k: number): Int32Array {
  const sizes = new Array<number>(k).fill(0);
  for (const l of labels) sizes[l]++;
  const order = sizes.map((s, g) => ({ s, g })).sort((x, y) => y.s - x.s || x.g - y.g);
  const rank = new Int32Array(k);
  order.forEach((o, i) => (rank[o.g] = i));
  return Int32Array.from(labels, l => rank[l]);
}

/**
 * Divides the papers into groups. With `wanted` the papers are cut into that
 * many groups (fewer if there are not enough papers). Without it the number
 * is chosen: of the numbers tried (three to ten for most sets, fewer for
 * small ones), the largest whose silhouette is close to the best one.
 */
export function groupVectors(vectors: Float64Array[], wanted?: number): Grouping {
  const n = vectors.length;
  if (n < MIN_TO_GROUP) return { labels: new Int32Array(n), count: n > 0 ? 1 : 0, separation: 0, tried: [] };
  const squared = squaredDistances(dotTable(vectors));
  const most = wanted !== undefined ? Math.min(wanted, MAX_GROUPS, n) : mostGroupsFor(n);
  const cuts = wardCuts(squared, n, most);
  if (wanted !== undefined) {
    const count = Math.max(1, most);
    return { labels: bySize(cuts[count], count), count, separation: silhouette(squared, n, cuts[count], count), tried: [] };
  }
  const tried: { groups: number; separation: number }[] = [];
  for (let k = n >= ENOUGH_FOR_THREE ? 3 : 2; k <= most; k++) tried.push({ groups: k, separation: silhouette(squared, n, cuts[k], k) });
  const best = Math.max(...tried.map(t => t.separation));
  // The largest number of groups that separates the papers nearly as well as the best does
  const chosen = [...tried].reverse().find(t => t.separation >= best * NEAR_BEST && t.separation > 0) ?? tried[0];
  return { labels: bySize(cuts[chosen.groups], chosen.groups), count: chosen.groups, separation: chosen.separation, tried };
}

/** The middle of each group: the mean of its papers' vectors, scaled to length one. */
export function centres(vectors: Float64Array[], labels: Int32Array, k: number): Float64Array[] {
  const dim = vectors[0]?.length ?? 0;
  const sums = Array.from({ length: k }, () => new Float64Array(dim));
  vectors.forEach((v, i) => {
    const sum = sums[labels[i]];
    for (let d = 0; d < dim; d++) sum[d] += v[d];
  });
  return sums.map(sum => unit(sum) ?? sum);
}

export interface Layout {
  /** A place for each paper on a flat map, each coordinate from -1 to 1 */
  points: { x: number; y: number }[];
  /** The places of the further vectors given, on the same map; one that falls off the map sits at its edge */
  extra: { x: number; y: number }[];
  /** The share of the papers' differences the map keeps, 0 to 1 */
  kept: number;
}

const dot = (a: Float64Array, b: Float64Array): number => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};

/**
 * The directions along which a set of rows varies most, strongest first, at
 * right angles to each other and to `avoid`. Found by repeated multiplication
 * from fixed starting vectors, so the answer is the same every time.
 */
function mainDirections(rows: Float64Array[], dim: number, count: number, avoid: Float64Array[] = []): { direction: Float64Array; strength: number }[] {
  const found: { direction: Float64Array; strength: number }[] = [];
  for (let c = 0; c < count; c++) {
    const others = [...avoid, ...found.map(f => f.direction)];
    let v: Float64Array = Float64Array.from({ length: dim }, (_, i) => Math.sin(i * 12.9898 + c * 4.1 + 1) + 0.3);
    let strength = 0;
    for (let round = 0; round < 300; round++) {
      const next: Float64Array = new Float64Array(dim);
      for (const row of rows) {
        const along = dot(row, v);
        for (let i = 0; i < dim; i++) next[i] += along * row[i];
      }
      for (const other of others) {
        const along = dot(next, other);
        for (let i = 0; i < dim; i++) next[i] -= along * other[i];
      }
      const norm = Math.sqrt(dot(next, next));
      if (!(norm > 1e-12)) {
        strength = 0;
        break;
      }
      for (let i = 0; i < dim; i++) next[i] /= norm;
      const settled = Math.abs(norm - strength) <= 1e-9 * norm;
      v = next;
      strength = norm;
      if (settled && round > 5) break;
    }
    if (!(strength > 1e-12)) break;
    found.push({ direction: v, strength });
  }
  return found;
}

/**
 * Lays the papers out on a flat map. The map looks at the papers from the
 * side that sets the groups' centres furthest apart, so groups show as
 * regions; where the groups leave a direction to spare (one or two groups),
 * it is the one along which the papers differ most. Several hundred
 * dimensions do not fit in two: `kept` says how much of the papers'
 * differences the map shows, and papers of different groups can still land
 * on top of each other.
 */
export function layOut(vectors: Float64Array[], labels: Int32Array, k: number, extra: Float64Array[] = []): Layout {
  const n = vectors.length;
  const dim = vectors[0]?.length ?? 0;
  const nowhere = extra.map(() => ({ x: 0, y: 0 }));
  if (n < 3 || dim === 0) return { points: vectors.map((_, i) => ({ x: n === 2 ? (i === 0 ? -1 : 1) : 0, y: 0 })), extra: nowhere, kept: 1 };
  const mean = new Float64Array(dim);
  for (const v of vectors) for (let i = 0; i < dim; i++) mean[i] += v[i] / n;
  const rows = vectors.map(v => Float64Array.from(v, (x, i) => x - mean[i]));
  let spread = 0;
  for (const row of rows) spread += dot(row, row);
  if (!(spread > 1e-12)) return { points: vectors.map(() => ({ x: 0, y: 0 })), extra: nowhere, kept: 1 };

  // Each group's centre, weighted by the square root of its size so that large groups count for more
  const sizes = new Array<number>(k).fill(0);
  const middles = Array.from({ length: k }, () => new Float64Array(dim));
  rows.forEach((row, i) => {
    sizes[labels[i]]++;
    const middle = middles[labels[i]];
    for (let d = 0; d < dim; d++) middle[d] += row[d];
  });
  const weighted = middles.filter((_, g) => sizes[g] > 0).map((middle, g) => Float64Array.from(middle, x => x / Math.sqrt(sizes[g])));
  const axes = k > 1 ? mainDirections(weighted, dim, 2).map(f => f.direction) : [];
  if (axes.length < 2) axes.push(...mainDirections(rows, dim, 2 - axes.length, axes).map(f => f.direction));

  const along = (row: Float64Array, axis: Float64Array | undefined): number => (axis ? dot(row, axis) : 0);
  const xs = rows.map(row => along(row, axes[0]));
  const ys = rows.map(row => along(row, axes[1]));
  // An axis is as good reversed: turn each so that its furthest paper is on the positive side
  const turn = [xs, ys].map(values => {
    let peak = 0;
    for (let i = 1; i < n; i++) if (Math.abs(values[i]) > Math.abs(values[peak])) peak = i;
    if (values[peak] >= 0) return 1;
    for (let i = 0; i < n; i++) values[i] = -values[i];
    return -1;
  });
  let shown = 0;
  for (let i = 0; i < n; i++) shown += xs[i] * xs[i] + ys[i] * ys[i];
  const reach = Math.max(...xs.map(Math.abs), ...ys.map(Math.abs)) || 1;
  const round3 = (v: number): number => Math.round((v / reach) * 1000) / 1000;
  const edge = (v: number): number => Math.max(-1, Math.min(1, round3(v)));
  return {
    points: xs.map((x, i) => ({ x: round3(x), y: round3(ys[i]) })),
    extra: extra.map(v => {
      const row = Float64Array.from(v, (x, i) => x - mean[i]);
      return { x: edge(turn[0] * along(row, axes[0])), y: edge(turn[1] * along(row, axes[1])) };
    }),
    kept: Math.min(1, Math.max(0, shown / spread)),
  };
}

// Words that say nothing about a paper's subject: grammar, and the words papers use about themselves
const COMMON_WORDS = new Set(`a an the of and in on for to with by from at as is are or be been its it this that these those their our we
via using use used based towards toward into over under between among across within without about against through during
new novel study studies analysis approach approaches method methods paper review case results result effect effects role
can not no do does how what why when which who than then also both more most some such only one two three first second
vs versus et al part i ii iii meta research current future trends overview challenges perspectives application applications
evidence insights implications pre non multi`.split(/\s+/));

/** The words and two-word phrases of a title that could describe a subject. */
export function titleTerms(title: string): Set<string> {
  const tokens = normalizeText(title).split(" ");
  const terms = new Set<string>();
  let before: string | null = null;
  for (const token of tokens) {
    const useful = token.length > 2 && !COMMON_WORDS.has(token) && !/^\d+$/.test(token);
    if (!useful) {
      before = null;
      continue;
    }
    terms.add(token);
    if (before) terms.add(`${before} ${token}`);
    before = token;
  }
  return terms;
}

/**
 * For each group, the words that set its titles apart: common in the group's
 * titles and rare in the others'. Up to `most` per group, the most telling
 * first. A group may have none.
 */
export function groupTerms(titles: string[], labels: Int32Array, k: number, most = 4): string[][] {
  const sizes = new Array<number>(k).fill(0);
  const inGroup = Array.from({ length: k }, () => new Map<string, number>());
  const everywhere = new Map<string, number>();
  titles.forEach((title, i) => {
    sizes[labels[i]]++;
    for (const term of titleTerms(title)) {
      inGroup[labels[i]].set(term, (inGroup[labels[i]].get(term) ?? 0) + 1);
      everywhere.set(term, (everywhere.get(term) ?? 0) + 1);
    }
  });
  const n = titles.length;
  return inGroup.map((counts, g) => {
    const size = sizes[g];
    const others = n - size;
    // A term must be in at least two of the group's titles, and in a tenth of them
    const floor = Math.max(2, Math.ceil(size / 10));
    // A word that nearly always comes inside one phrase is left to the phrase: "retinopathy" to "diabetic retinopathy"
    const inPhrase = new Set<string>();
    for (const [term, count] of counts) {
      if (count < floor || !term.includes(" ")) continue;
      for (const word of term.split(" ")) if (count >= 0.8 * (counts.get(word) ?? 0)) inPhrase.add(word);
    }
    const scored: { term: string; score: number; share: number }[] = [];
    for (const [term, count] of counts) {
      if (count < floor || inPhrase.has(term)) continue;
      const share = count / size;
      const elsewhere = others > 0 ? ((everywhere.get(term) ?? 0) - count) / others : 0;
      // How much more usual the term is here than elsewhere, weighted by how usual it is here
      const score = share * Math.log((share + 0.01) / (elsewhere + 0.01));
      if (score > 0) scored.push({ term, score, share });
    }
    scored.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term));
    // One word is not said twice: "language" adds nothing beside "language models", nor "model" beside "models"
    const stem = (word: string): string => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);
    const chosen: string[] = [];
    const taken = new Set<string>();
    for (const { term } of scored) {
      if (chosen.length >= most) break;
      const parts = term.split(" ").map(stem);
      if (parts.some(part => taken.has(part))) continue;
      chosen.push(term);
      for (const part of parts) taken.add(part);
    }
    return chosen;
  });
}
