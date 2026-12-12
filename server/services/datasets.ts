// The Datasets API hands out links to whole-corpus files. What is here reads
// those links: the file each is for, when it stops working, and how big the
// file is. Nothing is downloaded.
import { SIZE_PROBES_AT_ONCE, SIZE_PROBE_BUDGET_MS, SIZE_PROBE_MAX_FILES, SIZE_PROBE_TIMEOUT_MS } from "../constants.js";
import type { DatasetFile } from "../output-types.js";

/** A release is named by its date. */
export const RELEASE_ID = /^\d{4}-\d{2}-\d{2}$/;
/** Dataset names are short words with hyphens and underscores, such as "paper-ids" and "embeddings-specter_v2". */
export const DATASET_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** The file a link is for: the last part of its path. */
export function fileNameOf(url: string): string {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : "file";
  } catch {
    return "file";
  }
}

/**
 * When a signed link stops working. Amazon writes this two ways: as the
 * moment itself (Expires, in seconds since 1970), or as the moment of signing
 * and a number of seconds (X-Amz-Date and X-Amz-Expires). Null when the link
 * says neither.
 */
export function linkExpiry(url: string): Date | null {
  let query: URLSearchParams;
  try {
    query = new URL(url).searchParams;
  } catch {
    return null;
  }
  const at = Number(query.get("Expires"));
  if (query.get("Expires") && Number.isFinite(at) && at > 0) return new Date(at * 1000);
  const signed = query.get("X-Amz-Date")?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  const lasts = Number(query.get("X-Amz-Expires"));
  if (signed && Number.isFinite(lasts) && lasts > 0) {
    const [, y, mo, d, h, mi, s] = signed.map(Number);
    return new Date(Date.UTC(y, mo - 1, d, h, mi, s) + lasts * 1000);
  }
  return null;
}

/** When the first of several links stops working, as an ISO date and time. */
export function earliestExpiry(urls: string[]): string | null {
  let first: Date | null = null;
  for (const url of urls) {
    const at = linkExpiry(url);
    if (at && (!first || at < first)) first = at;
  }
  return first ? first.toISOString() : null;
}

/** A size as people say it, in the decimal units Semantic Scholar's own descriptions use: "228 MB", "1.8 GB". */
export function formatBytes(bytes: number): string {
  const units = ["bytes", "kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  if (unit === 0) return `${Math.round(value)} ${value === 1 ? "byte" : "bytes"}`;
  return `${value >= 99.5 ? Math.round(value) : value >= 9.95 ? value.toFixed(1).replace(/\.0$/, "") : value.toFixed(2).replace(/\.?0+$/, "")} ${units[unit]}`;
}

/** The sizes added up; null unless every one is known. */
export function totalBytes(files: DatasetFile[]): number | null {
  let total = 0;
  for (const file of files) {
    if (file.bytes == null) return null;
    total += file.bytes;
  }
  return files.length > 0 ? total : null;
}

/** The releases on either side of a date that is not itself a release. `releases` is in date order, oldest first. */
export function nearestReleases(releases: string[], wanted: string): { before: string | null; after: string | null } {
  let before: string | null = null;
  for (const release of releases) {
    if (release < wanted) before = release;
    else if (release > wanted) return { before, after: release };
  }
  return { before, after: null };
}

/**
 * The size of the file behind a link, read by asking for its first byte: the
 * reply says how long the whole file is. Null when the link will not say.
 */
async function sizeOf(url: string): Promise<number | null> {
  try {
    if (new URL(url).protocol !== "https:") return null;
    const resp = await fetch(url, { headers: { Range: "bytes=0-0" }, signal: AbortSignal.timeout(SIZE_PROBE_TIMEOUT_MS) });
    await resp.body?.cancel().catch(() => undefined);
    const total = resp.headers.get("content-range")?.match(/\/(\d+)\s*$/);
    return resp.status === 206 && total ? Number(total[1]) : null;
  } catch {
    return null;
  }
}

/** Timing for the size requests; the tests shorten it. */
export const sizeProbe = { budgetMs: SIZE_PROBE_BUDGET_MS, maxFiles: SIZE_PROBE_MAX_FILES };

/**
 * The sizes of the files behind some links, in the same order. A few are
 * asked at a time; after the time allowed, and beyond the most files allowed,
 * the rest are left unknown, so a long list cannot hold up the reply.
 */
export async function sizesOf(urls: string[]): Promise<(number | null)[]> {
  const sizes: (number | null)[] = urls.map(() => null);
  const stopAt = Date.now() + sizeProbe.budgetMs;
  const todo = Math.min(urls.length, sizeProbe.maxFiles);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < todo && Date.now() < stopAt) {
      const i = next++;
      sizes[i] = await sizeOf(urls[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(SIZE_PROBES_AT_ONCE, todo) }, worker));
  return sizes;
}

/** Links made into files, with their sizes where they can be read. */
export async function filesFrom(urls: string[]): Promise<DatasetFile[]> {
  const sizes = await sizesOf(urls);
  return urls.map((url, i) => ({ name: fileNameOf(url), url, bytes: sizes[i] }));
}
