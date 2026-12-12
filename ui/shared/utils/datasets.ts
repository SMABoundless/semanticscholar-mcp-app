// What the dataset views work out from the links they are given: sizes in
// words, how long the links still work, and the two files a reader can save
// to do the downloading (a list of links, and a shell script).
//
// Every function here is pure, so it can be tested without a browser.
import type { DatasetFile, DatasetFilesOutput, DatasetUpdatesOutput } from "../../../server/output-types";

/** A size as people say it, in decimal units: "228 MB", "1.8 GB". The server's text uses the same rule. */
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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A release is named by its date: "2026-12-08" is shown as "8 December 2026". */
export function releaseDate(id: string): string {
  const parts = id.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const month = parts ? MONTHS[Number(parts[2]) - 1] : undefined;
  return parts && month ? `${Number(parts[3])} ${month} ${parts[1]}` : id;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "30 files · 6.66 GB", or what is known of the sizes when not all could be read. */
export function sizeSummary(files: DatasetFile[]): string {
  const count = plural(files.length, "file");
  const known = files.filter((f) => f.bytes != null);
  if (known.length === 0) return files.length === 0 ? count : `${count} · sizes not known`;
  const sum = formatBytes(known.reduce((total, f) => total + (f.bytes ?? 0), 0));
  return known.length === files.length ? `${count} · ${sum}` : `${count} · ${sum} for the ${known.length.toLocaleString("en-US")} measured`;
}

export interface Expiry {
  expired: boolean;
  /** "about 7 days left", "about 5 hours left", "less than an hour left"; empty when the links do not say */
  left: string;
}

/** How long the links still work, at the moment `now` (milliseconds since 1970). */
export function expiry(expiresAt: string | null, now: number): Expiry {
  const at = expiresAt ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(at)) return { expired: false, left: "" };
  const ms = at - now;
  if (ms <= 0) return { expired: true, left: "" };
  const hours = ms / 3_600_000;
  if (hours < 1) return { expired: false, left: "less than an hour left" };
  if (hours < 36) return { expired: false, left: `about ${plural(Math.round(hours), "hour")} left` };
  return { expired: false, left: `about ${plural(Math.round(hours / 24), "day")} left` };
}

/** "2026-12-19 20:14 UTC" */
export function utcMinute(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** A name that is safe as a file or folder name, and inside a shell script. */
export function safeName(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[.-]+/, "_");
  return safe || "file";
}

/** The links one to a line, for a download manager or `wget -i`. */
export function linkList(files: DatasetFile[]): string {
  return files.map((f) => f.url).join("\n") + (files.length > 0 ? "\n" : "");
}

/** Text inside single quotes in a shell script. */
const quoted = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;

interface Wanted {
  /** Where the file goes, under the script's folder */
  path: string;
  url: string;
}

function script(title: string, folder: string, wanted: Wanted[], notes: string[], expiresAt: string | null): string {
  const lines = [
    "#!/bin/sh",
    `# ${title}`,
    ...notes.map((note) => `# ${note}`),
    `# Downloads into the folder ${folder}, one file after another, with curl.`,
    expiresAt ? `# The links stop working at ${utcMinute(expiresAt)}. After that, fetch new links and save a new script.` : "# The links work for a limited time. If they are refused, fetch new links and save a new script.",
    "# Run it again to carry on: files already here are skipped, and a broken download picks up where it stopped.",
    "# Made by the Semantic Scholar MCP app from the links Semantic Scholar's Datasets API gave.",
    "set -eu",
    "",
    "get() {",
    '  if [ -f "$1" ]; then echo "Have $1"; return 0; fi',
    '  mkdir -p "$(dirname "$1")"',
    '  echo "Getting $1"',
    '  if curl -fL --retry 3 -C - -o "$1.part" "$2"; then mv "$1.part" "$1"; else',
    '    echo "Could not get $1. Run this script again to carry on; if the links have stopped working, fetch new ones." >&2',
    "    exit 1",
    "  fi",
    "}",
    "",
    ...wanted.map((w) => `get ${quoted(`${folder}/${w.path}`)} ${quoted(w.url)}`),
    "",
    `echo ${quoted(`Done: ${plural(wanted.length, "file")} in ${folder}`)}`,
    "",
  ];
  return lines.join("\n");
}

export interface SavedFile {
  filename: string;
  text: string;
}

/** A shell script that downloads every file of a dataset. */
export function filesScript(data: DatasetFilesOutput): SavedFile {
  const folder = safeName(`${data.dataset}-${data.release}`);
  return {
    filename: `download-${folder}.sh`,
    text: script(
      `Semantic Scholar dataset "${data.dataset}", release ${data.release}.`,
      folder,
      data.files.map((f) => ({ path: safeName(f.name), url: f.url })),
      [`${sizeSummary(data.files).replace(" · ", ", ")}. Each file is gzip-compressed, with one JSON record to a line.`],
      data.expires_at,
    ),
  };
}

const twoDigits = (n: number): string => String(n).padStart(2, "0");

/** A shell script that downloads the changes between two releases, a folder to a step, in the order to apply them. */
export function updatesScript(data: DatasetUpdatesOutput): SavedFile {
  const folder = safeName(`${data.dataset}-updates-${data.start_release}-to-${data.end_release}`);
  const wanted = data.steps.flatMap((step, i) => {
    const part = `${twoDigits(i + 1)}-${safeName(step.from_release)}-to-${safeName(step.to_release)}`;
    return [
      ...step.update_files.map((f) => ({ path: `${part}/updates/${safeName(f.name)}`, url: f.url })),
      ...step.delete_files.map((f) => ({ path: `${part}/deletes/${safeName(f.name)}`, url: f.url })),
    ];
  });
  return {
    filename: `download-${folder}.sh`,
    text: script(
      `Updates to the Semantic Scholar dataset "${data.dataset}", from release ${data.start_release} to ${data.end_release}.`,
      folder,
      wanted,
      [
        `${plural(data.steps.length, "step")}, ${sizeSummary(allFiles(data)).replace(" · ", ", ")}.`,
        "Apply the numbered folders in order. In each, first add the records in updates, putting each in place of",
        "any record with the same key; then remove the records named in deletes.",
      ],
      data.expires_at,
    ),
  };
}

/** Every file of every step, in the order to apply them. */
export function allFiles(data: DatasetUpdatesOutput): DatasetFile[] {
  return data.steps.flatMap((step) => [...step.update_files, ...step.delete_files]);
}

/** The releases before one, the newest first: the ones a copy could be at when bringing it up to that one. */
export function earlierReleases(releases: string[], than: string): string[] {
  return releases.filter((r) => r < than).sort().reverse();
}
