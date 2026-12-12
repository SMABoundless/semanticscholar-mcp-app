import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { DATASETS_API, RELEASES_HELD_MS } from "../constants.js";
import type { DatasetFile, DatasetFilesOutput, DatasetListOutput, DatasetUpdateStep, DatasetUpdatesOutput } from "../output-types.js";
import { DATASET_NAME, RELEASE_ID, earliestExpiry, fileNameOf, filesFrom, formatBytes, nearestReleases, sizesOf, totalBytes } from "../services/datasets.js";
import { boundedList, num } from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, toolResult } from "../services/result.js";
import { S2Error, apiKey, errorMessage, s2Request } from "../services/s2-client.js";

interface S2Release {
  release_id?: string;
  README?: string;
  datasets?: { name?: string; description?: string; README?: string }[] | null;
}

interface S2DatasetFiles {
  name?: string;
  description?: string;
  README?: string;
  files?: string[] | null;
}

interface S2Diffs {
  dataset?: string;
  start_release?: string;
  end_release?: string;
  diffs?: { from_release?: string; to_release?: string; update_files?: string[] | null; delete_files?: string[] | null }[] | null;
}

/** Something wrong with what was asked for, said in words the reader can act on. */
class DatasetProblem extends Error {}

// The list of releases, oldest first. It changes about once a week.
let held: { at: number; releases: string[] } | null = null;

/** Forgets the releases held. For the tests. */
export function clearDatasetCache(): void {
  held = null;
}

async function allReleases(): Promise<string[]> {
  if (held && Date.now() - held.at < RELEASES_HELD_MS) return held.releases;
  const list = await s2Request<unknown>({ base: DATASETS_API, path: "/release/" });
  const releases = (Array.isArray(list) ? list : []).filter((r): r is string => typeof r === "string" && RELEASE_ID.test(r)).sort();
  held = { at: Date.now(), releases };
  return releases;
}

/** The release meant: "latest" is turned into its date, and a date that is not a release is refused with the ones beside it. */
async function resolveRelease(raw: string | undefined, releases: string[]): Promise<string> {
  const asked = (raw ?? "latest").trim().toLowerCase();
  if (asked === "" || asked === "latest") {
    if (releases.length === 0) throw new DatasetProblem("Semantic Scholar lists no releases at the moment. Try again shortly.");
    return releases[releases.length - 1];
  }
  if (!RELEASE_ID.test(asked)) throw new DatasetProblem(`A release is named by its date, as YYYY-MM-DD, or "latest". "${raw}" is neither.`);
  if (!releases.includes(asked)) {
    const { before, after } = nearestReleases(releases, asked);
    const near = before && after ? `The releases on either side are ${before} and ${after}.`
      : before ? `The latest release is ${before}.`
      : after ? `The first release is ${after}.`
      : "";
    throw new DatasetProblem(`There is no release dated ${asked}. ${near} dataset_list shows every release.`.replace(/\s+/g, " "));
  }
  return asked;
}

function datasetName(raw: string): string {
  const name = raw.trim().toLowerCase();
  if (!DATASET_NAME.test(name)) throw new DatasetProblem(`"${raw}" is not a dataset name. Names look like "papers", "paper-ids" or "embeddings-specter_v2"; dataset_list shows them.`);
  return name;
}

const clean = (text: string | undefined): string | null => text?.trim() || null;

async function releaseInfo(release: string): Promise<S2Release> {
  return s2Request<S2Release>({ base: DATASETS_API, path: `/release/${release}` });
}

/** What to say when a request failed. */
async function problemText(e: unknown, release?: string): Promise<string> {
  if (e instanceof DatasetProblem) return e.message;
  if (e instanceof S2Error) {
    if (e.status === 401 || e.status === 403) {
      return apiKey()
        ? `Semantic Scholar refused the API key (HTTP ${e.status}). Download links need a working key: check SEMANTICSCHOLAR_API_KEY.`
        : "Download links need a Semantic Scholar API key, and none is set. Keys are free (https://www.semanticscholar.org/product/api): set SEMANTICSCHOLAR_API_KEY in the server's settings and restart it. dataset_list works without a key.";
    }
    if (e.status === 404 && /no dataset named/i.test(e.detail) && release) {
      // Say which datasets the release does have, when that can be read
      const names = await releaseInfo(release).then(info => (info.datasets ?? []).map(d => d.name).filter(Boolean), () => []);
      return `${e.detail}.${names.length > 0 ? ` Its datasets are: ${names.join(", ")}.` : " dataset_list shows the datasets of a release."}`;
    }
    if (e.status === 404 && /no diffs available/i.test(e.detail)) {
      return "Semantic Scholar has no updates from that release: it keeps them only from more recent ones. Start from a later release, or download the whole dataset afresh with dataset_files.";
    }
    if (e.status === 404) return `Semantic Scholar answered: ${e.detail}. dataset_list shows the releases and the datasets of each.`;
  }
  return errorMessage(e);
}

const failed = (text: string) => ({ isError: true as const, content: [{ type: "text" as const, text }] });

/** "2026-12-19 14:08 UTC" */
const when = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** "30 files, 6.83 GB in all", or what is known of the sizes when not all could be read. */
export function sizeLine(files: DatasetFile[]): string {
  const count = `${num(files.length)} file${files.length === 1 ? "" : "s"}`;
  const total = totalBytes(files);
  if (total != null) return `${count}, ${formatBytes(total)}${files.length > 1 ? " in all" : ""}`;
  const known = files.filter(f => f.bytes != null);
  if (known.length === 0) return `${count} (their sizes could not be read)`;
  return `${count}; the ${num(known.length)} whose size could be read come to ${formatBytes(known.reduce((sum, f) => sum + (f.bytes ?? 0), 0))}`;
}

const fileLine = (file: DatasetFile): string => `${file.name}${file.bytes != null ? ` — ${formatBytes(file.bytes)}` : ""}`;

const expiryLine = (expiresAt: string | null): string =>
  expiresAt
    ? `The download links work until ${when(expiresAt)}. After that, ask again for new ones.`
    : "The download links work for a limited time. If one is refused, ask again for new ones.";

const LINKS_ELSEWHERE = "The links are in the view, which can copy them or save them as a list or a download script. Pass include_links=true to have them in this reply.";

const WHAT_DATASETS_ARE = "The datasets are the whole of Semantic Scholar's corpus as files: one JSON record per line, gzip-compressed, from a few hundred megabytes to hundreds of gigabytes per dataset. They are for people who want to run their own analysis over everything. To look papers up, the search tools are the way; nothing here is searched or downloaded by this server.";

export function registerDatasetTools(server: McpServer): void {
  registerAppTool(server, "dataset_list", {
    title: "Semantic Scholar Datasets",
    description: `List the datasets Semantic Scholar publishes for download, and its releases. ${WHAT_DATASETS_ARE}

Args:
  - release (string): a release date as YYYY-MM-DD, or "latest" (default). A new release appears about once a week.

Returns: the datasets of the release, each with Semantic Scholar's one-line description (what the records are, roughly how many, in how many files), and the dates of the releases. Typical datasets: papers, abstracts, authors, citations, paper-ids, publication-venues, tldrs, s2orc (full text of open-access papers) and the SPECTER embeddings. Use dataset_files for a dataset's documentation and download links, and dataset_updates for the changes between two releases. No API key is needed for this tool.`,
    inputSchema: z.object({
      release: z.string().trim().default("latest").describe('A release date as YYYY-MM-DD, or "latest" (default)'),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/dataset-list.html" } },
  }, async ({ release }) => {
    try {
      const releases = await allReleases();
      const id = await resolveRelease(release, releases);
      const info = await releaseInfo(id);
      const latest = releases.length > 0 ? releases[releases.length - 1] : null;
      const output: DatasetListOutput = {
        release: info.release_id ?? id,
        latest,
        releases: [...releases].reverse(),
        readme: clean(info.README),
        datasets: (info.datasets ?? []).filter(d => d.name).map(d => ({ name: d.name!, description: clean(d.description)?.replace(/\s*\n\s*/g, " ") ?? "", readme: clean(d.README) })),
      };
      const lines = [`## Semantic Scholar datasets: release ${output.release}${output.release === latest ? " (the latest)" : latest ? ` (the latest is ${latest})` : ""}`];
      if (releases.length > 0) lines.push(`${num(releases.length)} releases, from ${releases[0]} to ${latest}. The newest: ${output.releases.slice(0, 5).join(", ")}.`);
      lines.push("", `${num(output.datasets.length)} dataset${output.datasets.length === 1 ? "" : "s"} in this release:`);
      for (const d of output.datasets) lines.push(`- **${d.name}**: ${d.description || "No description given."}`);
      lines.push("", "These are files to download, not something this server searches. dataset_files gives a dataset's documentation (what each record holds, its licence) and its download links; dataset_updates gives the changes between two releases. Both need an API key.");
      if (output.readme) lines.push("", "### About the datasets (Semantic Scholar's note)", output.readme);
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return failed(await problemText(error));
    }
  });

  registerAppTool(server, "dataset_files", {
    title: "Files of a Semantic Scholar Dataset",
    description: `Get one dataset's documentation and the links to download its files. ${WHAT_DATASETS_ARE}

Args:
  - dataset (string): the dataset's name, as dataset_list gives it, e.g. "papers", "abstracts", "citations", "tldrs", "s2orc", "embeddings-specter_v2"
  - release (string): a release date as YYYY-MM-DD, or "latest" (default)
  - include_links (boolean): put the download links in the reply (default false: they are long, and the view has them)

Returns: Semantic Scholar's documentation of the dataset (the fields of a record, the licence, how to cite it), the number of files and their total size, each file's name and size, and when the links stop working. The links are signed and last about a week; anyone holding one can download that file until then. The view can copy the links or save them as a list or as a shell script that downloads every file with curl. An API key is required.`,
    inputSchema: z.object({
      dataset: z.string().trim().min(1).describe('The dataset\'s name, e.g. "papers", "abstracts", "citations", "tldrs"'),
      release: z.string().trim().default("latest").describe('A release date as YYYY-MM-DD, or "latest" (default)'),
      include_links: z.boolean().default(false).describe("Put the download links in the reply (default false)"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/dataset-files.html" } },
  }, async ({ dataset, release, include_links }) => {
    let id: string | undefined;
    try {
      const name = datasetName(dataset);
      id = await resolveRelease(release, await allReleases());
      const data = await s2Request<S2DatasetFiles>({ base: DATASETS_API, path: `/release/${id}/dataset/${encodeURIComponent(name)}` });
      const urls = (data.files ?? []).filter((u): u is string => typeof u === "string" && u.length > 0);
      const files = await filesFrom(urls);
      const output: DatasetFilesOutput = {
        release: id, dataset: data.name ?? name, description: clean(data.description)?.replace(/\s*\n\s*/g, " ") ?? "", readme: clean(data.README),
        files, total_bytes: totalBytes(files), expires_at: earliestExpiry(urls), fetched_at: new Date().toISOString(),
      };
      const lines = [`## Dataset "${output.dataset}", release ${id}`];
      if (output.description) lines.push(output.description);
      if (files.length === 0) {
        lines.push("Semantic Scholar lists no files for this dataset in this release.");
      } else {
        lines.push(`${sizeLine(files)}, to download.`, expiryLine(output.expires_at));
      }
      if (output.readme) lines.push("", "### Documentation (Semantic Scholar's)", output.readme);
      if (files.length > 0) {
        lines.push("", "### Files", boundedList(files, {
          full: (f, n) => `${n}. ${fileLine(f)}${include_links ? `\n   ${f.url}` : ""}`,
          brief: (f, n) => `${n}. ${fileLine(f)}`,
          more: "Every file and its link is in the view, which can copy the links or save them as a list or a download script.",
        }).replace(/\n\n---\n\n/g, "\n"));
        if (!include_links) lines.push("", LINKS_ELSEWHERE);
      }
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return failed(await problemText(error, id));
    }
  });

  registerAppTool(server, "dataset_updates", {
    title: "Updates to a Semantic Scholar Dataset",
    description: `Get the changes to one dataset between two releases, for bringing a downloaded copy up to date without downloading it all again.

Args:
  - dataset (string): the dataset's name, as dataset_list gives it
  - from_release (string): the release the copy is at now, as YYYY-MM-DD
  - to_release (string): the release to bring it to, as YYYY-MM-DD, or "latest" (default)
  - include_links (boolean): put the download links in the reply (default false)

Returns: one step for each release in between, in the order to apply them. Each step has files of records to add or to put in place of the record with the same key, and files of records to remove. With the number and total size of the files, and when the links stop working. Semantic Scholar keeps updates only from fairly recent releases; for an older copy, download the dataset afresh with dataset_files. An API key is required.`,
    inputSchema: z.object({
      dataset: z.string().trim().min(1).describe("The dataset's name"),
      from_release: z.string().trim().min(1).describe("The release the copy is at now, as YYYY-MM-DD"),
      to_release: z.string().trim().default("latest").describe('The release to bring it to, as YYYY-MM-DD, or "latest" (default)'),
      include_links: z.boolean().default(false).describe("Put the download links in the reply (default false)"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/dataset-updates.html" } },
  }, async ({ dataset, from_release, to_release, include_links }) => {
    let to: string | undefined;
    try {
      const name = datasetName(dataset);
      const releases = await allReleases();
      if (/^latest$/i.test(from_release.trim())) throw new DatasetProblem("from_release is the release your copy is at now, so it cannot be \"latest\". Give its date, as YYYY-MM-DD.");
      const from = await resolveRelease(from_release, releases);
      to = await resolveRelease(to_release, releases);
      if (from === to) throw new DatasetProblem(`A copy at release ${from} is already at release ${to}: there is nothing to apply.`);
      if (from > to) throw new DatasetProblem(`from_release must be the earlier of the two: ${from} is after ${to}.`);
      const data = await s2Request<S2Diffs>({ base: DATASETS_API, path: `/diffs/${from}/to/${to}/${encodeURIComponent(name)}` });
      const raw = (data.diffs ?? []).map(d => ({
        from_release: d.from_release ?? "", to_release: d.to_release ?? "",
        updates: (d.update_files ?? []).filter(Boolean), deletes: (d.delete_files ?? []).filter(Boolean),
      }));
      // The sizes are asked for in the order the files are to be applied, so a long run of steps has them for its first ones
      const urls = raw.flatMap(d => [...d.updates, ...d.deletes]);
      const sizes = await sizesOf(urls);
      let at = 0;
      const file = (url: string): DatasetFile => ({ name: fileNameOf(url), url, bytes: sizes[at++] });
      const steps: DatasetUpdateStep[] = raw.map(d => ({ from_release: d.from_release, to_release: d.to_release, update_files: d.updates.map(file), delete_files: d.deletes.map(file) }));
      const all = steps.flatMap(s => [...s.update_files, ...s.delete_files]);
      const output: DatasetUpdatesOutput = {
        dataset: data.dataset ?? name, start_release: data.start_release ?? from, end_release: data.end_release ?? to,
        steps, file_count: all.length, total_bytes: totalBytes(all), expires_at: earliestExpiry(urls), fetched_at: new Date().toISOString(),
      };
      const lines = [`## Updates to "${output.dataset}" from release ${output.start_release} to ${output.end_release}`];
      if (steps.length === 0) {
        lines.push("Semantic Scholar lists no changes between these releases.");
        return toolResult(lines.join("\n"), output);
      }
      lines.push(
        `${num(steps.length)} step${steps.length === 1 ? "" : "s"}, one per release; ${sizeLine(all)}.`,
        "Apply the steps in order. In each, first add the records in the update files, putting each in place of any record with the same key; then remove the records named in the delete files. The dataset's documentation (dataset_files) names its key.",
        expiryLine(output.expires_at), "",
      );
      const part = (files: DatasetFile[], what: string): string => {
        const total = totalBytes(files);
        return `${num(files.length)} ${what}${total != null ? ` (${formatBytes(total)})` : ""}`;
      };
      for (const s of steps) lines.push(`- ${s.from_release} → ${s.to_release}: ${part(s.update_files, `update file${s.update_files.length === 1 ? "" : "s"}`)}, ${part(s.delete_files, `delete file${s.delete_files.length === 1 ? "" : "s"}`)}`);
      if (include_links) {
        const entries = steps.flatMap(s => [
          ...s.update_files.map(f => ({ label: `${s.from_release} → ${s.to_release}, update`, file: f })),
          ...s.delete_files.map(f => ({ label: `${s.from_release} → ${s.to_release}, delete`, file: f })),
        ]);
        lines.push("", "### Files, in the order to apply them", boundedList(entries, {
          full: (e, n) => `${n}. [${e.label}] ${fileLine(e.file)}\n   ${e.file.url}`,
          brief: (e, n) => `${n}. [${e.label}] ${fileLine(e.file)}`,
          more: "Every file and its link is in the view, which can copy the links or save them as a list or a download script.",
        }).replace(/\n\n---\n\n/g, "\n"));
      } else {
        lines.push("", LINKS_ELSEWHERE);
      }
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return failed(await problemText(error, to));
    }
  });
}
