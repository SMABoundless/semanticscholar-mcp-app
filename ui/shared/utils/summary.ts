// The one-line label a folded view shows: what was asked for, the headline
// result, and anything the reader should not miss while the view is shut.
//
// Every function here is pure, so the labels can be tested without a browser.

import { allFiles, sizeSummary } from "./datasets";
import type {
  AuthorBatchOutput, AuthorOutput, AuthorPapersOutput, AuthorSearchOutput, AutocompleteOutput, BulkSearchOutput, CheckReferencesOutput, CitationsOutput,
  ClusterPapersOutput, DatasetFilesOutput, DatasetListOutput, DatasetUpdatesOutput, SnowballOutput,
  ExportOutput, OffsetPage, PaperAuthorsOutput, PaperBatchOutput, PaperDetailOutput, PaperSearchOutput, RecommendationsOutput,
  SnippetSearchOutput,
} from "../../../server/output-types";

export interface SummaryAlert {
  /** bad: something is wrong. warn: worth a look. */
  tone: "bad" | "warn";
  text: string;
}

export interface ViewSummary {
  /** What was asked for, e.g. Search: “open access” */
  title: string;
  /** Headline results, most important first */
  facts: string[];
  /** Shown as badges, so they stand out in a folded view */
  alerts: SummaryAlert[];
}

type Args = Record<string, unknown>;

const num = (n: number): string => Math.round(n).toLocaleString("en-US");
const count = (n: number, one: string, many: string = `${one}s`): string => `${num(n)} ${n === 1 ? one : many}`;
const quote = (value: string): string => `“${value}”`;
const shorten = (value: string, max = 70): string => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);
const present = (items: (string | null | undefined | false)[]): string[] => items.filter((s): s is string => Boolean(s));

const NOTHING: SummaryAlert = { tone: "warn", text: "Nothing found" };

/** "showing 11–20", or nothing when the whole set is on the page. */
export function shownRange(p: OffsetPage): string | null {
  if (p.count === 0 || (p.offset === 0 && p.next === null)) return null;
  return `showing ${num(p.offset + 1)}–${num(p.offset + p.count)}`;
}

function pageSummary(title: string, p: OffsetPage, one: string, many?: string): ViewSummary {
  if (p.count === 0 && p.offset === 0) return { title, facts: [], alerts: [NOTHING] };
  return { title, facts: present([p.total != null ? count(p.total, one, many) : null, shownRange(p)]), alerts: [] };
}

const missing = (notFound: string[]): SummaryAlert[] => (notFound.length > 0 ? [{ tone: "warn", text: `${num(notFound.length)} not found` }] : []);

const on = <T>(fn: (data: T, args: Args) => ViewSummary) => fn as (data: unknown, args: Args) => ViewSummary;

function paper(p: PaperDetailOutput): ViewSummary {
  const first = p.authors[0]?.name;
  return {
    title: shorten(p.title),
    facts: present([
      first ? (p.authors.length > 1 ? `${first} et al.` : first) : null,
      p.year != null ? String(p.year) : null,
      count(p.citation_count, "citation"),
    ]),
    alerts: [],
  };
}

function recommendations(d: RecommendationsOutput): ViewSummary {
  const seed = d.positive[0];
  const title = d.mode === "paper"
    ? `Similar to ${seed?.title ? quote(shorten(seed.title, 60)) : "one paper"}`
    : `Recommendations from ${count(d.positive.length, "example")}${d.negative.length > 0 ? `, ${num(d.negative.length)} to avoid` : ""}`;
  if (d.papers.length === 0) return { title, facts: [], alerts: [NOTHING] };
  return { title, facts: [count(d.papers.length, "paper"), d.pool === "all-cs" ? "all computer science" : "recent papers"], alerts: [] };
}

const SUMMARIES: Record<string, (data: unknown, args: Args) => ViewSummary> = {
  paper_search: on<PaperSearchOutput>((d) => pageSummary(`Search: ${quote(shorten(d.query))}`, d.page, "paper")),
  paper_search_bulk: on<BulkSearchOutput>((d) =>
    d.total === 0
      ? { title: `Bulk search: ${shorten(d.query)}`, facts: [], alerts: [NOTHING] }
      : {
          title: `Bulk search: ${shorten(d.query)}`,
          facts: present([count(d.total, "paper"), d.count < d.total && d.count > 0 ? `showing ${num(d.offset + 1)}–${num(d.offset + d.count)}` : null]),
          alerts: [],
        }),
  paper_match: on<PaperDetailOutput>(paper),
  paper_get: on<PaperDetailOutput>(paper),
  paper_autocomplete: on<AutocompleteOutput>((d) => ({
    title: `Titles beginning ${quote(shorten(d.query))}`,
    facts: d.matches.length > 0 ? [count(d.matches.length, "suggestion")] : [],
    alerts: d.matches.length > 0 ? [] : [NOTHING],
  })),
  paper_batch: on<PaperBatchOutput>((d) => ({
    title: "Papers by ID",
    facts: [count(d.papers.length, "paper")],
    alerts: missing(d.not_found),
  })),
  paper_citations: on<CitationsOutput>((d) => ({
    title: `Citing: ${quote(shorten(d.paper.title, 60))}`,
    facts: present([
      `cited ${count(d.paper.citation_count, "time")}`,
      d.paper.influential_citation_count ? `${num(d.paper.influential_citation_count)} influential` : null,
      d.fetched > 0 && d.fetched < d.paper.citation_count ? `${num(d.fetched)} fetched` : null,
    ]),
    alerts: d.fetched === 0 && d.page.offset === 0 ? [{ tone: "warn", text: "No citing papers" }] : [],
  })),
  paper_references: on<CitationsOutput>((d) => ({
    title: `References of: ${quote(shorten(d.paper.title, 60))}`,
    facts: present([
      d.paper.reference_count != null ? count(d.paper.reference_count, "reference") : null,
      d.fetched > 0 && d.fetched < (d.paper.reference_count ?? 0) ? `${num(d.fetched)} fetched` : null,
    ]),
    alerts: d.fetched === 0 && d.page.offset === 0 ? [{ tone: "warn", text: d.withheld ? "Withheld by the publisher" : "No references listed" }] : [],
  })),
  paper_authors: on<PaperAuthorsOutput>((d) =>
    pageSummary(d.paper.title ? `Authors of ${quote(shorten(d.paper.title, 60))}` : "Authors of a paper", { ...d.page, total: d.page.total ?? d.page.count }, "author")),
  author_search: on<AuthorSearchOutput>((d) => pageSummary(`Author search: ${quote(shorten(d.query))}`, d.page, "profile")),
  author_get: on<AuthorOutput>((d) => ({
    title: d.name,
    facts: present([d.affiliations[0] ? shorten(d.affiliations[0], 40) : null, `h-index ${num(d.h_index)}`, count(d.paper_count, "paper")]),
    alerts: [],
  })),
  author_batch: on<AuthorBatchOutput>((d) => ({ title: "Authors by ID", facts: [count(d.authors.length, "profile")], alerts: missing(d.not_found) })),
  author_papers: on<AuthorPapersOutput>((d) => pageSummary(`Papers by ${d.author.name ?? `author ${d.author.id}`}`, d.page, "paper")),
  recommendations_for_paper: on<RecommendationsOutput>(recommendations),
  recommendations_from_lists: on<RecommendationsOutput>(recommendations),
  snippet_search: on<SnippetSearchOutput>((d) => ({
    title: `Passages: ${quote(shorten(d.query))}`,
    facts: d.count > 0 ? [count(d.count, "passage"), `from ${count(d.groups.length, "paper")}`] : [],
    alerts: d.count > 0 ? [] : [NOTHING],
  })),
  dataset_list: on<DatasetListOutput>((d) => ({
    title: `Datasets: release ${d.release}`,
    facts: present([count(d.datasets.length, "dataset"), d.latest === d.release ? "the latest release" : null]),
    alerts: d.datasets.length === 0 ? [NOTHING] : d.latest && d.latest !== d.release ? [{ tone: "warn", text: "Not the latest" }] : [],
  })),
  dataset_files: on<DatasetFilesOutput>((d) => ({
    title: `Dataset files: ${d.dataset}`,
    facts: d.files.length > 0 ? [`release ${d.release}`, ...sizeSummary(d.files).split(" · ")] : [`release ${d.release}`],
    alerts: d.files.length === 0 ? [{ tone: "warn", text: "No files" }] : [],
  })),
  dataset_updates: on<DatasetUpdatesOutput>((d) => ({
    title: `Dataset updates: ${d.dataset}`,
    facts: present([`${d.start_release} to ${d.end_release}`, count(d.steps.length, "step"), d.file_count > 0 ? sizeSummary(allFiles(d)).split(" · ").slice(0, 2).join(", ") : null]),
    alerts: d.file_count === 0 ? [{ tone: "warn", text: "No changes" }] : [],
  })),
  cluster_papers: on<ClusterPapersOutput>((d) => {
    const k = d.groups.length;
    return {
      title: `Grouped: ${shorten(d.source.label)}`,
      facts: present([
        k > 1 ? `${count(d.placed, "paper")} in ${k} groups` : d.considered > 0 ? count(d.considered, "paper") : null,
        d.without_embedding.length > 0 && k > 1 ? `${num(d.without_embedding.length)} not placed` : null,
      ]),
      alerts: d.considered === 0 ? [NOTHING] : k <= 1 ? [{ tone: "warn", text: "Too few to group" }] : [],
    };
  }),
  snowball_papers: on<SnowballOutput>((d) => {
    const read = d.seeds.filter((s) => s.state === "read").length;
    const top = d.by_seeds[0];
    return {
      title: `Snowballing from ${count(d.seeds.length, "seed")}`,
      facts: present([
        d.candidates_total > 0 ? count(d.candidates_total, "candidate") : null,
        // The best-connected papers are the point of the exercise
        top && top.seeds > 1 ? `${num(top.papers)} linked to ${top.seeds === d.seeds.length ? `all ${top.seeds}` : top.seeds} seeds` : null,
      ]),
      alerts: [
        ...(d.seeds.length === 0 ? [{ tone: "warn", text: "No seeds" } as SummaryAlert] : []),
        ...(d.waiting > 0 ? [{ tone: "warn", text: `${num(read)} of ${num(d.seeds.length)} seeds read` } as SummaryAlert] : []),
        ...(d.seeds.some((s) => s.state === "failed") ? [{ tone: "bad", text: `${num(d.seeds.filter((s) => s.state === "failed").length)} not read` } as SummaryAlert] : []),
        ...(d.seeds.length > 0 && d.waiting === 0 && d.candidates_total === 0 ? [NOTHING] : []),
        ...missing(d.not_found),
      ],
    };
  }),
  check_references: on<CheckReferencesOutput>((d) => {
    const s = d.summary;
    return {
      title: `${count(s.total, "reference")} checked`,
      facts: present([
        s.matched + s.likely > 0 ? `${num(s.matched + s.likely)} found` : null,
        s.unchecked > 0 ? `${num(s.unchecked)} not checked yet` : null,
      ]),
      alerts: [
        ...(s.possible > 0 ? [{ tone: "warn", text: `${num(s.possible)} to check` } as SummaryAlert] : []),
        ...(s.not_found > 0 ? [{ tone: "warn", text: `${num(s.not_found)} not found` } as SummaryAlert] : []),
        ...(s.errors > 0 ? [{ tone: "bad", text: `${num(s.errors)} failed` } as SummaryAlert] : []),
      ],
    };
  }),
  export_papers: on<ExportOutput>((d) => ({
    title: `${{ ris: "RIS", bibtex: "BibTeX", csv: "CSV" }[d.format]} export`,
    facts: d.records > 0 ? present([count(d.records, "record"), d.duplicates_removed > 0 ? `${num(d.duplicates_removed)} repeats removed` : null]) : [],
    alerts: [...(d.records === 0 ? [{ tone: "warn", text: "Nothing to export" } as SummaryAlert] : []), ...missing(d.not_found)],
  })),
};

/** The label for a tool's result. A tool with no entry gets a plain one, so a new view is never left blank. */
export function summarize(toolName: string, data: unknown, args: Args = {}): ViewSummary {
  const fn = SUMMARIES[toolName];
  if (!fn) return { title: "Result", facts: [], alerts: [] };
  try {
    return fn(data, args);
  } catch {
    // Data in a shape the summary does not expect must not take the view down
    return { title: "Result", facts: [], alerts: [] };
  }
}

/** Every tool with a label of its own; the tests check that none is missing. */
export const SUMMARIZED_TOOLS = Object.keys(SUMMARIES);
