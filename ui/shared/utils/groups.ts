// Helpers for the view that shows papers grouped by similarity. All pure, so
// they can be tested without a browser.
import type { ClusterPapersOutput, GroupedPaper, PaperGroup } from "../../../server/output-types";

export type GroupOrder = "typical" | "cited" | "newest" | "seed";

/** A group's papers in the order asked for. "typical" is the order they arrive in. */
export function orderPapers(papers: GroupedPaper[], order: GroupOrder): GroupedPaper[] {
  if (order === "typical") return papers;
  const sorted = [...papers];
  if (order === "cited") sorted.sort((a, b) => b.paper.citation_count - a.paper.citation_count);
  else if (order === "newest") sorted.sort((a, b) => (b.paper.publication_date ?? String(b.paper.year ?? "")).localeCompare(a.paper.publication_date ?? String(a.paper.year ?? "")));
  else sorted.sort((a, b) => (b.seed_similarity ?? -1) - (a.seed_similarity ?? -1));
  return sorted;
}

/** "2015–2024" or "2021"; null when no paper of the group has a year. */
export function yearSpan(group: Pick<PaperGroup, "year_from" | "year_to">): string | null {
  if (group.year_from == null || group.year_to == null) return null;
  return group.year_from === group.year_to ? String(group.year_from) : `${group.year_from}–${group.year_to}`;
}

/** Every paper's ID, placed or not, so the same papers can be grouped again. */
export function allPaperIds(data: Pick<ClusterPapersOutput, "groups" | "without_embedding">): string[] {
  return [...data.groups.flatMap((g) => g.papers.map((m) => m.paper.id)), ...data.without_embedding.map((p) => p.id)].filter(Boolean);
}

export interface MapFrame {
  width: number;
  height: number;
  /** Turns a map coordinate (-1 to 1) into a place in the drawing */
  place: (x: number, y: number) => { px: number; py: number };
}

/**
 * Fits the papers' places into a drawing of the given width, keeping the map's
 * proportions: distances across and up mean the same. The height follows from
 * how tall the papers spread, within limits.
 */
export function frameFor(points: { x: number; y: number }[], width: number, pad = 28, minHeight = 220, maxHeight = 460): MapFrame {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const left = Math.min(...xs, 0);
  const right = Math.max(...xs, 0);
  const bottom = Math.min(...ys, 0);
  const top = Math.max(...ys, 0);
  const across = Math.max(right - left, 1e-6);
  const up = Math.max(top - bottom, 1e-6);
  let scale = (width - 2 * pad) / across;
  let height = up * scale + 2 * pad;
  if (height > maxHeight) {
    scale = (maxHeight - 2 * pad) / up;
    height = maxHeight;
  }
  height = Math.max(height, minHeight);
  const offsetX = (width - across * scale) / 2;
  const offsetY = (height - up * scale) / 2;
  return {
    width, height,
    place: (x, y) => ({ px: offsetX + (x - left) * scale, py: offsetY + (top - y) * scale }),
  };
}

/** The index of the place nearest a point, or -1 when none is within `reach`. */
export function nearestPlace(places: { px: number; py: number }[], px: number, py: number, reach: number): number {
  let best = -1;
  let least = reach * reach;
  places.forEach((p, i) => {
    const d = (p.px - px) ** 2 + (p.py - py) ** 2;
    if (d <= least) {
      least = d;
      best = i;
    }
  });
  return best;
}

/** Moves labels that sit on top of each other apart, a little at a time, keeping them inside the drawing. */
export function spreadLabels(labels: { px: number; py: number }[], gap: number, width: number, height: number): { px: number; py: number }[] {
  const out = labels.map((l) => ({ ...l }));
  for (let round = 0; round < 24; round++) {
    let moved = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        let dx = out[j].px - out[i].px;
        let dy = out[j].py - out[i].py;
        const d = Math.hypot(dx, dy);
        if (d >= gap) continue;
        if (d < 1e-6) {
          dx = 1;
          dy = 0;
        }
        const push = (gap - d) / 2 + 0.5;
        const norm = Math.hypot(dx, dy);
        out[i].px -= (dx / norm) * push;
        out[i].py -= (dy / norm) * push;
        out[j].px += (dx / norm) * push;
        out[j].py += (dy / norm) * push;
        moved = true;
      }
    }
    for (const l of out) {
      l.px = Math.min(width - gap / 2, Math.max(gap / 2, l.px));
      l.py = Math.min(height - gap / 2, Math.max(gap / 2, l.py));
    }
    if (!moved) break;
  }
  return out;
}
