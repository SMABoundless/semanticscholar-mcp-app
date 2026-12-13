// Makes a page per view that shows the built view with made-up data, for
// looking at the views in a browser without a host or a network connection.
//
//   npm run build && npm run preview
//   open dist/preview/paper-search.html     (add #dark for the dark theme,
//                                            #open for views that start open,
//                                            or #dark-open for both)
//   open dist/preview/all.html              (every view stacked, as in a chat)
//
// Every view has a page of its own name; "paper-search-empty" is a search
// that found nothing.
//
// Each page embeds the built view in a frame and plays the host's part of the
// MCP Apps handshake: it answers the view's hello, then hands it a tool result.
// Buttons that call the server (paging, export, recommendations) get a
// refusal, since there is no server. This checks layout and colour only; the
// sandbox, links, clipboard and downloads have to be tested in a real host.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type {
  AuthorBatchOutput, AuthorOutput, AuthorPapersOutput, AuthorSearchOutput, AutocompleteOutput, BulkSearchOutput, CheckReferencesOutput, CheckedReference, CitationOutput,
  ClusterPapersOutput, GroupedPaper, PaperGroup,
  DatasetFile, DatasetFilesOutput, DatasetListOutput, DatasetUpdatesOutput,
  CitationsOutput, ExportOutput, PaperAuthorsOutput, PaperBatchOutput, PaperDetailOutput, PaperOutput, PaperSearchOutput,
  RecommendationsOutput, SnippetSearchOutput, SnowballCandidate, SnowballLink, SnowballOutput, SnowballSeed,
} from "../server/output-types.js";

const UI = "dist/ui";
const OUT = "dist/preview";

// ---------- Made-up data ----------

const id = (n: number): string => `feed${String(n).padStart(36, "0")}`;

const TITLES = [
  "An invented study of sample titles in preview data",
  "Placeholder findings on the layout of result cards: a made-up review",
  "Example record with a longer title that wraps onto a second line to show how the card copes with it",
  "Made-up methods for telling one citation from another",
];

const paper = (n: number, over: Partial<PaperOutput> = {}): PaperOutput => ({
  id: id(n),
  corpus_id: 9000000 + n,
  title: TITLES[n % TITLES.length],
  authors: [{ id: "9001", name: "Ada Example" }, { id: "9002", name: "Ben Sample" }, { id: null, name: "Chen Placeholder" }, { id: "9004", name: "Dee Mockup" }].slice(0, (n % 4) + 1),
  year: 2025 - (n % 6),
  publication_date: `${2025 - (n % 6)}-0${(n % 9) + 1}-15`,
  venue: ["Journal of Preview Data", "Conference on Made-up Results", "arXiv.org"][n % 3],
  venue_type: ["journal", "conference", null][n % 3],
  volume: n % 3 === 0 ? "12" : null,
  pages: n % 3 === 0 ? "101-118" : null,
  types: [["JournalArticle"], ["Conference"], ["JournalArticle", "Review"]][n % 3],
  fields_of_study: ["Computer Science"],
  citation_count: [1284, 96, 7, 0][n % 4],
  influential_citation_count: [112, 9, 0, 0][n % 4],
  reference_count: 42,
  doi: n % 3 === 2 ? null : `10.1234/preview.${n}`,
  arxiv: n % 3 === 2 ? `2501.0000${n}` : null,
  pmid: null,
  pmcid: null,
  url: `https://www.semanticscholar.org/paper/${id(n)}`,
  open_access: n % 2 === 0,
  pdf_url: n % 2 === 0 ? `https://example.org/preview-${n}.pdf` : null,
  full_text: n % 3 === 2 ? null : { url: `https://libkey.io/libraries/0/10.1234/preview.${n}`, via: "LibKey" },
  tldr: n % 4 === 3 ? null : "This made-up paper shows how a one-sentence summary sits under a title, and that it stays readable when it runs to a second line.",
  abstract: n % 4 === 1 ? null : "This abstract is placeholder text. It stands in for the summary a real paper would carry, and is long enough to show how the expandable abstract lays out its lines when opened. Nothing in it is a finding.",
  abstract_truncated: n % 4 === 2,
  ...over,
});

const papers = (count = 4, from = 0): PaperOutput[] => Array.from({ length: count }, (_, n) => paper(from + n));

const detail: PaperDetailOutput = {
  ...paper(0),
  external_ids: [
    { name: "DOI", value: "10.1234/preview.0" }, { name: "ArXiv", value: "2501.00000" }, { name: "ACL", value: "P25-1000" },
    { name: "DBLP", value: "conf/preview/Example25" }, { name: "CorpusId", value: "9000000" },
  ],
  s2_fields_of_study: [{ category: "Computer Science", source: "s2-fos-model" }, { category: "Linguistics", source: "s2-fos-model" }],
  bibtex: "@Article{Example2025AnIS,\n author = {Ada Example},\n journal = {Journal of Preview Data},\n title = {An invented study of sample titles in preview data},\n volume = {12},\n pages = {101-118},\n year = {2025}\n}",
  text_availability: "fulltext",
  license: "CCBY",
  matched: null,
};

const author = (n: number): AuthorOutput => ({
  id: String(9001 + n),
  name: ["Ada Example", "Ben Sample", "A. Example"][n % 3],
  affiliations: n % 3 === 2 ? [] : [["University of Examples"], ["Institute for Preview Data", "Sample College"]][n % 2],
  homepage: n === 0 ? "https://example.org/~ada" : null,
  url: `https://www.semanticscholar.org/author/${9001 + n}`,
  paper_count: [214, 37, 3][n % 3],
  citation_count: [18450, 912, 11][n % 3],
  h_index: [58, 14, 2][n % 3],
  orcid: n === 0 ? "0000-0002-1825-0097" : null,
  dblp: n % 3 === 2 ? null : ["Ada Example", "Ben Sample"][n % 2],
});

const citation = (n: number): CitationOutput => ({
  paper: paper(n + 1, { tldr: null }),
  influential: n % 3 === 0,
  intents: [["methodology", "background"], ["background"], [], ["result"]][n % 4],
  contexts: [
    [
      { text: "We follow the made-up procedure of Example et al. (2025), fitting the placeholder model on the sample corpus before any card is laid out.", intents: ["methodology"] },
      { text: "Earlier work on preview data (Example et al., 2025; Sample, 2023) set out the questions this section returns to.", intents: ["background"] },
    ],
    [{ text: "Result cards have been studied before [12, 14], mostly with invented data.", intents: ["background"] }],
    [],
    [{ text: "Our figures agree with those reported in [3], within the margin a placeholder allows.", intents: ["result"] }],
  ][n % 4],
});

const header = { id: id(0), title: TITLES[0], year: 2025, citation_count: 1284, influential_citation_count: 112, reference_count: 42, url: `https://www.semanticscholar.org/paper/${id(0)}` };

const citations = (direction: "citations" | "references"): CitationsOutput => ({
  direction,
  paper: header,
  page: direction === "citations" ? { total: 1284, offset: 0, count: 50, limit: 50, next: 50 } : { total: 42, offset: 0, count: 42, limit: 50, next: null },
  filter: { intent: null, influential_only: false },
  fetched: direction === "citations" ? 50 : 42,
  counts: direction === "citations"
    ? { background: 31, methodology: 12, result: 4, influential: 6, with_context: 38 }
    : { background: 24, methodology: 9, result: 2, influential: 5, with_context: 33 },
  citations: [
    ...Array.from({ length: 4 }, (_, n) => citation(n)),
    ...(direction === "references"
      ? [{ paper: paper(9, { id: "", url: "", title: "A handbook of examples (a reference outside the corpus)", authors: [], year: null, venue: null, venue_type: null, doi: null, arxiv: null, abstract: null, tldr: null, pdf_url: null, open_access: false, full_text: null, citation_count: 0 }), influential: false, intents: [], contexts: [] }]
      : []),
  ],
});

const search: PaperSearchOutput = {
  query: "preview data layout",
  filters: [{ label: "Year", value: "2020-" }, { label: "Fields of study", value: "Computer Science" }, { label: "Open-access PDF only", value: "yes" }],
  page: { total: 1234, offset: 10, count: 4, limit: 10, next: 20 },
  papers: papers(),
};

const bulk: BulkSearchOutput = {
  query: '("preview data" | "sample data") +layout -survey',
  filters: [{ label: "Year", value: "2015-2025" }],
  sort: "citationCount:desc",
  total: 3412, batch_size: 1000, offset: 0, count: 4, next: { token: null, offset: 50 },
  papers: papers().map(p => ({ ...p, tldr: null })),
};

const recommendations = (mode: "paper" | "lists"): RecommendationsOutput => ({
  mode,
  pool: mode === "paper" ? "recent" : null,
  positive: mode === "paper" ? [{ id: id(0), title: TITLES[0], year: 2025 }] : [{ id: id(0), title: TITLES[0], year: 2025 }, { id: id(3), title: TITLES[3], year: 2022 }, { id: id(7), title: null, year: null }],
  negative: mode === "paper" ? [] : [{ id: id(2), title: TITLES[2], year: 2023 }],
  papers: papers(4, 4).map(p => ({ ...p, tldr: null })),
});

const snippets: SnippetSearchOutput = {
  query: "how are result cards laid out with made-up data",
  filters: [{ label: "Year", value: "2019-" }],
  count: 4,
  groups: [
    {
      id: "CorpusId:9000000", corpus_id: "9000000", title: TITLES[0], authors: ["Ada Example", "Ben Sample"], url: "https://api.semanticscholar.org/CorpusID:9000000", license: "CCBY", oa_status: "GOLD",
      snippets: [
        { text: "Result cards are laid out in a single column so that each made-up record keeps its title, authors and counts together; the layout does not change with the data shown.", kind: "body", section: "3.1 Layout", score: 0.82 },
        { text: "We describe how cards built from invented data behave when a title wraps, and report no findings, since there are none.", kind: "abstract", section: null, score: 0.74 },
      ],
    },
    {
      id: "CorpusId:9000003", corpus_id: "9000003", title: TITLES[3], authors: ["Dee Mockup"], url: "https://api.semanticscholar.org/CorpusID:9000003", license: null, oa_status: null,
      snippets: [
        { text: "Made-up data let a layout be judged before any real result arrives (see also the cards in Figure 2).", kind: "body", section: "Discussion", score: 0.61 },
        { text: "Made-up methods for telling one citation from another", kind: "title", section: null, score: 0.44 },
      ],
    },
  ],
};

const RIS = `TY  - JOUR\r\nTI  - ${TITLES[0]}\r\nAU  - Example, Ada\r\nAU  - Sample, Ben\r\nT2  - Journal of Preview Data\r\nPY  - 2025\r\nVL  - 12\r\nSP  - 101\r\nEP  - 118\r\nDO  - 10.1234/preview.0\r\nDB  - Semantic Scholar\r\nER  - \r\n\r\nTY  - CONF\r\nTI  - ${TITLES[1]}\r\nAU  - Example, Ada\r\nT2  - Conference on Made-up Results\r\nPY  - 2024\r\nER  - \r\n`;

const exported: ExportOutput = {
  format: "ris", filename: "semantic-scholar-export-2026-12-12.ris", mime_type: "application/x-research-info-systems", content: RIS,
  records: 2, abstracts: true, duplicates_removed: 1, not_found: ["DOI:10.9999/none"], exported_at: "2026-12-12T15:04:00.000Z",
};

const checkedRow = (index: number, input: string, status: CheckedReference["status"], method: CheckedReference["method"], n: number | null, notes: string[] = [], over: Partial<CheckedReference> = {}): CheckedReference => ({
  index, input, status, method, paper: n == null ? null : { ...paper(n), tldr: null, abstract: null }, title_similarity: n == null ? null : 1, title_says_retracted: false, notes, ...over,
});

const checkedRows: CheckedReference[] = [
  checkedRow(1, "10.1234/preview.0", "matched", "doi", 0),
  checkedRow(2, "Example, A. (2024). Placeholder findings on the layout of result cards: A made-up review. Conference on Made-up Results, 12–24.", "likely", "title_match", 1),
  checkedRow(3, "Sample B, Placeholder C. Made-up methods for telling one citation from another. J Preview Data. 2019;4:1-9. doi:10.1234/preview.4", "possible", "doi", 4,
    ["The identifier leads to this paper, but its title does not match the citation text."], { title_similarity: 0.14 }),
  checkedRow(4, "Example, A., Sample, B., & Placeholder, C. (2016). Example record with a longer title that wraps onto a second line to show how the card copes with it. arXiv preprint.", "possible", "search", 2,
    ["The citation's year differs from the paper's (2023)."]),
  checkedRow(5, "Mockup, D. (2021). An invented reference that no index holds: Notes toward a preview. Journal of Things That Do Not Exist, 3(1), 1–10.", "not_found", null, null),
  checkedRow(6, "Example A. RETRACTED: A made-up study later withdrawn. J Preview Data. 2020;5:10-20. PMID: 30000006", "matched", "pmid", 3, ["The title of this paper in Semantic Scholar marks it as retracted or withdrawn."],
    { title_says_retracted: true, paper: { ...paper(3), title: "RETRACTED: A made-up study later withdrawn", tldr: null, abstract: null } }),
  checkedRow(7, "Sample, B. (2022). A citation the check did not reach before its time was up. Journal of Preview Data, 9, 5–6.", "unchecked", null, null, ["Not reached before this call ran out of time. Check it in another call."]),
  checkedRow(8, "Placeholder, C. (2023). Another citation waiting for its turn. Conference on Made-up Results.", "unchecked", null, null, ["Not reached before this call ran out of time. Check it in another call."]),
];

const checked: CheckReferencesOutput = {
  results: checkedRows,
  summary: { total: 8, matched: 2, likely: 1, possible: 2, not_found: 1, unchecked: 2, errors: 0 },
};

// Papers grouped by similarity: four made-up groups of different sizes, each a cloud of dots round its middle
const GROUP_PLAN = [
  { x: -0.55, y: 0.18, size: 34, terms: ["placeholder cards", "layout", "wrapping"], fields: ["Computer Science", "Art"] },
  { x: 0.28, y: 0.42, size: 22, terms: ["made-up citations", "intent"], fields: ["Computer Science", "Linguistics"] },
  { x: 0.42, y: -0.34, size: 15, terms: ["sample titles", "preview data", "invented"], fields: ["Linguistics"] },
  { x: -0.1, y: -0.5, size: 9, terms: [], fields: ["Education", "Computer Science"] },
];
// Stands in for chance: the same scatter every time the preview is built
const scatter = (n: number): number => Math.sin(n * 12.9898) * 43758.5453 % 1;
let groupedSoFar = 0;
const previewGroups: PaperGroup[] = GROUP_PLAN.map((plan, g) => {
  const members: GroupedPaper[] = Array.from({ length: plan.size }, (_, i) => {
    const n = groupedSoFar + i;
    const spread = 0.05 + 0.3 * Math.abs(scatter(n + 1));
    const angle = scatter(n + 101) * Math.PI * 2;
    return {
      paper: paper(n, { fields_of_study: plan.fields.slice(0, 1 + (n % 2)), year: 2025 - ((n * 3 + g) % 9) }),
      x: Math.round((plan.x + spread * Math.cos(angle)) * 1000) / 1000,
      y: Math.round((plan.y + spread * 0.7 * Math.sin(angle)) * 1000) / 1000,
      centrality: Math.round((0.97 - spread * 0.3) * 1000) / 1000,
      seed_similarity: Math.round((0.93 - g * 0.03 - spread * 0.1) * 1000) / 1000,
    };
  }).sort((a, b) => b.centrality - a.centrality);
  groupedSoFar += plan.size;
  const years = members.map(m => m.paper.year ?? 2025).sort((a, b) => a - b);
  return {
    number: g + 1, size: plan.size, terms: plan.terms,
    fields: plan.fields.map((name, i) => ({ name, count: Math.ceil(plan.size / (i + 1)) })),
    year_from: years[0], year_to: years[years.length - 1], year_median: years[Math.floor((years.length - 1) / 2)],
    x: plan.x, y: plan.y, seed_similarity: Math.round((0.9 - g * 0.03) * 1000) / 1000, papers: members,
  };
});
const grouped: ClusterPapersOutput = {
  source: { kind: "search", label: "Search: “preview data layout” · Year: 2017-" },
  considered: 82, left_out: 918, placed: 80, groups: previewGroups, groups_asked: null, separation: 0.071, map_kept: 0.16,
  without_embedding: [paper(90, { title: "A made-up paper Semantic Scholar has no embedding for", tldr: null }), paper(91, { title: "Another placeholder without a vector", abstract: null })],
  not_found: [],
  seed: { id: id(0), title: TITLES[0], year: 2025, url: `https://www.semanticscholar.org/paper/${id(0)}`, x: -0.42, y: 0.3, nearest_group: 1, in_set: true },
  seed_problem: null,
};

// Made-up datasets. Their links lead nowhere; they stop working a week after the page is made, as real ones do.
const DAY = 24 * 60 * 60 * 1000;
const linksEnd = new Date(Date.now() + 7 * DAY).toISOString();
const dataFile = (folder: string, n: number, bytes: number | null): DatasetFile => {
  const name = `20261211_000000_${String(n).padStart(5, "0")}_sample_${id(n).slice(4, 12)}.gz`;
  return { name, url: `https://example.org/preview/${folder}/${name}?Expires=1797710917&Signature=made-up`, bytes };
};
const README = `Made-up dataset for the preview

The "sample-summaries" dataset stands in for a real one. A record looks like this:

  corpusid   the paper's number in the corpus (the key)
  text       a one-sentence summary

LICENSE
A real dataset names its licence here.

ATTRIBUTION
A real dataset says here how to cite it.`;
const datasetFiles: DatasetFilesOutput = {
  release: "2026-12-08", dataset: "sample-summaries", description: "A made-up dataset of one-sentence summaries. 58M records in 6 200MB files.", readme: README,
  files: [228, 221, 217, 230, 209, 224].map((mb, n) => dataFile("staging/2026-12-08/sample-summaries", n + 1, mb * 1_000_000 + 524_225)),
  total_bytes: null, expires_at: linksEnd, fetched_at: new Date().toISOString(),
};
datasetFiles.total_bytes = datasetFiles.files.reduce((sum, f) => sum + (f.bytes ?? 0), 0);
const updateStep = (from: string, to: string, n: number, updates: number[], deletes: number[]) => ({
  from_release: from, to_release: to,
  update_files: updates.map((kb, i) => dataFile(`updates/${from}-to-${to}/sample-summaries`, n + i, kb * 1000)),
  delete_files: deletes.map((kb, i) => dataFile(`deletes/${from}-to-${to}/sample-summaries`, n + 10 + i, kb * 1000)),
});
const datasetUpdates: DatasetUpdatesOutput = {
  dataset: "sample-summaries", start_release: "2026-11-17", end_release: "2026-12-08",
  steps: [
    updateStep("2026-11-17", "2026-11-24", 20, [10_900, 11_200, 10_700, 10_800], [15, 16, 14, 17]),
    updateStep("2026-11-24", "2026-12-01", 40, [], []),
    updateStep("2026-12-01", "2026-12-08", 60, [810, 790, 820, 805], [150, 160, 155, 156]),
  ],
  file_count: 16, total_bytes: null, expires_at: linksEnd, fetched_at: new Date().toISOString(),
};
datasetUpdates.total_bytes = datasetUpdates.steps.flatMap(s => [...s.update_files, ...s.delete_files]).reduce((sum, f) => sum + (f.bytes ?? 0), 0);
const datasetList: DatasetListOutput = {
  release: "2026-12-08", latest: "2026-12-08",
  releases: ["2026-12-08", "2026-12-01", "2026-11-24", "2026-11-17", "2026-11-10", "2026-11-03", "2026-10-27"],
  readme: "Made-up note for the preview.\n\nA real release says here who publishes the datasets and under what terms they may be used.",
  datasets: [
    { name: "sample-papers", description: "The core attributes of a made-up paper (title, authors, date). 200M records in 30 1.5GB files.", readme: README },
    { name: "sample-abstracts", description: "Made-up abstract text, where available. 100M records in 30 1.8GB files.", readme: README },
    { name: "sample-citations", description: "Instances where the bibliography of one made-up paper mentions another, with what the citation is for and the passage it occurs in. 2.4B records in 30 8.5GB files.", readme: README },
    { name: "sample-summaries", description: datasetFiles.description, readme: README },
  ],
};

const snowSeed = (n: number, over: Partial<SnowballSeed> = {}): SnowballSeed => ({
  number: n + 1, id: id(40 + n), title: TITLES[n % TITLES.length], year: 2024 - n, url: `https://www.semanticscholar.org/paper/${id(40 + n)}`,
  citation_count: [320, 4650, 88, 143, 12, 2104][n % 6], reference_count: [45, 30, 61, 38, 52, 5][n % 6],
  state: "read", references_read: [43, 0, 57, 38, 49, 0][n % 6], references_unmatched: [2, 0, 4, 0, 3, 0][n % 6], references_withheld: n % 6 === 1,
  citations_read: [320, 1000, 88, 143, 12, 1000][n % 6], citations_cut: n % 6 === 1 || n % 6 === 5, linked_seeds: [2, 1, 3, 2, 0, 1][n % 6], problem: null,
  ...over,
});
const link = (seed: number, kind: SnowballLink["kind"], influential = false, intents: string[] = []): SnowballLink => ({ seed, kind, influential, intents });
const snowCandidate = (n: number, links: SnowballLink[]): SnowballCandidate => ({
  paper: paper(n),
  seeds: new Set(links.map(l => l.seed)).size,
  cited_by_seeds: links.filter(l => l.kind === "cited_by_seed").length,
  cites_seeds: links.filter(l => l.kind === "cites_seed").length,
  influential_links: links.filter(l => l.influential).length,
  links,
});
const snowball: SnowballOutput = {
  direction: "both", seeds_from: "ids", seeds: [0, 1, 2, 3, 4, 5].map(n => snowSeed(n)), not_found: ["DOI:10.9999/none"], waiting: 0, citations_per_seed: 1000,
  filter: { year: null, intent: null, influential_only: false, min_seeds: 1 },
  candidates_total: 3265,
  by_seeds: [{ seeds: 5, papers: 1 }, { seeds: 4, papers: 3 }, { seeds: 3, papers: 9 }, { seeds: 2, papers: 111 }, { seeds: 1, papers: 3141 }],
  candidates: [
    snowCandidate(4, [link(2, "cites_seed"), link(3, "cites_seed", false, ["background"]), link(4, "cites_seed", true, ["methodology"]), link(5, "cites_seed"), link(6, "cites_seed")]),
    snowCandidate(5, [link(1, "cited_by_seed", true, ["methodology", "background"]), link(3, "cited_by_seed", false, ["background"]), link(4, "cited_by_seed"), link(6, "cites_seed", false, ["result"])]),
    snowCandidate(6, [link(2, "cites_seed"), link(4, "cites_seed"), link(5, "cites_seed"), link(6, "cites_seed")]),
    snowCandidate(7, [link(1, "cited_by_seed", false, ["background"]), link(3, "cited_by_seed", false, ["background"]), link(5, "cited_by_seed", true, ["methodology"])]),
    snowCandidate(8, [link(1, "cites_seed", false, ["methodology"]), link(3, "cites_seed")]),
    snowCandidate(9, [link(4, "cited_by_seed", false, ["background"]), link(4, "cites_seed")]),
    snowCandidate(10, [link(6, "cites_seed", true)]),
    snowCandidate(11, [link(3, "cited_by_seed")]),
  ],
};
const snowballWaiting: SnowballOutput = {
  ...snowball, seeds_from: "last_results", not_found: [],
  seeds: Array.from({ length: 14 }, (_, n) => (n < 9 ? snowSeed(n, { references_withheld: false, references_read: 40 + n, citations_cut: false, citations_read: 60 + 9 * n, citation_count: 60 + 9 * n })
    : n === 9 ? snowSeed(n, { state: "failed", references_read: null, citations_read: null, references_withheld: false, citations_cut: false, linked_seeds: 0, problem: "Semantic Scholar is not answering at the moment (HTTP 503). Try again shortly." })
    : snowSeed(n, { state: "waiting", references_read: null, citations_read: null, references_withheld: false, citations_cut: false, linked_seeds: 0 }))),
  waiting: 4, candidates_total: 912,
  by_seeds: [{ seeds: 4, papers: 2 }, { seeds: 3, papers: 14 }, { seeds: 2, papers: 96 }, { seeds: 1, papers: 800 }],
  candidates: snowball.candidates.slice(1, 6),
};

const PAGES: Record<string, { view: string; data: object }> = {
  "paper-search": { view: "paper-search", data: search },
  "paper-search-empty": { view: "paper-search", data: { query: "a search that finds nothing", filters: [], page: { total: 0, offset: 0, count: 0, limit: 10, next: null }, papers: [] } satisfies PaperSearchOutput },
  "paper-search-bulk": { view: "paper-search-bulk", data: bulk },
  "paper-match": { view: "paper-match", data: { ...detail, matched: { query: "invented study of sample titles", score: 164.8 } } satisfies PaperDetailOutput },
  "paper-autocomplete": { view: "paper-autocomplete", data: { query: "an invented st", matches: [0, 1, 3].map(n => ({ id: id(n), title: TITLES[n], authors_year: ["Example et al., 2025", "Example, 2024", null][n % 3], url: `https://www.semanticscholar.org/paper/${id(n)}` })) } satisfies AutocompleteOutput },
  "paper-get": { view: "paper-get", data: detail },
  "paper-batch": { view: "paper-batch", data: { papers: papers(3), not_found: ["DOI:10.9999/none", "ARXIV:0000.00000"] } satisfies PaperBatchOutput },
  "paper-citations": { view: "paper-citations", data: citations("citations") },
  "paper-references": { view: "paper-references", data: citations("references") },
  "paper-authors": { view: "paper-authors", data: { paper: { id: id(0), title: TITLES[0] }, page: { total: null, offset: 0, count: 2, limit: 100, next: null }, authors: [author(0), author(1)] } satisfies PaperAuthorsOutput },
  "author-search": { view: "author-search", data: { query: "ada example", page: { total: 12, offset: 0, count: 3, limit: 10, next: 10 }, authors: [author(0), author(1), author(2)] } satisfies AuthorSearchOutput },
  "author-get": { view: "author-get", data: author(0) },
  "author-batch": { view: "author-batch", data: { authors: [author(0), author(1)], not_found: ["999999999"] } satisfies AuthorBatchOutput },
  "author-papers": { view: "author-papers", data: { author: { id: "9001", name: "Ada Example", paper_count: 214 }, page: { total: 214, offset: 0, count: 4, limit: 10, next: 10 }, papers: papers().map(p => ({ ...p, tldr: null })) } satisfies AuthorPapersOutput },
  "recommendations-for-paper": { view: "recommendations-for-paper", data: recommendations("paper") },
  "recommendations-from-lists": { view: "recommendations-from-lists", data: recommendations("lists") },
  "snippet-search": { view: "snippet-search", data: snippets },
  "check-references": { view: "check-references", data: checked },
  "cluster-papers": { view: "cluster-papers", data: grouped },
  "cluster-papers-few": { view: "cluster-papers", data: { ...grouped, source: { kind: "ids", label: "5 papers named by ID" }, considered: 5, left_out: 0, placed: 5, groups: [{ ...previewGroups[3], number: 1, size: 5, terms: [], papers: previewGroups[3].papers.slice(0, 5) }], separation: 0, map_kept: 1, without_embedding: [], seed: null } satisfies ClusterPapersOutput },
  "snowball-papers": { view: "snowball-papers", data: snowball },
  "snowball-papers-waiting": { view: "snowball-papers", data: snowballWaiting },
  "export-papers": { view: "export-papers", data: exported },
  "dataset-list": { view: "dataset-list", data: datasetList },
  "dataset-list-older": { view: "dataset-list", data: { ...datasetList, release: "2026-11-10", datasets: datasetList.datasets.slice(0, 3) } satisfies DatasetListOutput },
  "dataset-files": { view: "dataset-files", data: datasetFiles },
  "dataset-files-expired": { view: "dataset-files", data: { ...datasetFiles, expires_at: "2026-11-30T14:08:00.000Z", fetched_at: "2026-11-23T14:08:00.000Z", files: datasetFiles.files.map((f, i) => (i > 2 ? { ...f, bytes: null } : f)), total_bytes: null } satisfies DatasetFilesOutput },
  "dataset-updates": { view: "dataset-updates", data: datasetUpdates },
};

// A view can also be shown with data saved from a real call:
//   npm run preview -- --with cluster-papers=/path/to/structured-content.json
// which adds the page <view>-given.html
const given = process.argv.indexOf("--with");
if (given >= 0 && process.argv[given + 1]) {
  const [view, ...file] = process.argv[given + 1].split("=");
  PAGES[`${view}-given`] = { view, data: JSON.parse(readFileSync(file.join("="), "utf8")) as object };
}

if (!existsSync(UI)) {
  console.error(`${UI}/ not found. Run "npm run build" first.`);
  process.exit(1);
}

// A view added later without preview data should not go unnoticed
const built = readdirSync(UI).filter(f => f.endsWith(".html")).map(f => basename(f, ".html"));
const shown = new Set(Object.values(PAGES).map(p => p.view));
const missing = built.filter(view => !shown.has(view));
if (missing.length > 0) {
  console.error(`No preview data for: ${missing.join(", ")}. Add them to PAGES in scripts/preview.ts.`);
  process.exit(1);
}

// What the tool was asked, for the views whose folded label quotes it
const ARGS: Record<string, Record<string, unknown>> = {
  "paper-search": { query: "preview data layout", year: "2020-" },
  "paper-search-empty": { query: "a search that finds nothing" },
  "paper-search-bulk": { query: bulk.query, sort: bulk.sort },
  "paper-citations": { paper_id: id(0) },
  "paper-references": { paper_id: id(0) },
  "author-search": { query: "ada example" },
  "snippet-search": { query: snippets.query },
  "cluster-papers": { query: "preview data layout", year: "2017-" },
  "dataset-files": { dataset: "sample-summaries" },
  "dataset-files-expired": { dataset: "sample-summaries" },
  "dataset-updates": { dataset: "sample-summaries", from_release: "2026-11-17" },
};

// What the views get when they call a tool themselves
const REPLIES: Record<string, object> = {
  paper_citations: citations("citations"),
  paper_references: citations("references"),
  recommendations_for_paper: recommendations("paper"),
  cluster_papers: { ...grouped, source: { kind: "ids", label: grouped.source.label }, left_out: 0, groups_asked: 4 } satisfies ClusterPapersOutput,
  dataset_files: datasetFiles,
  dataset_updates: datasetUpdates,
  snowball_papers: { ...snowball, filter: { ...snowball.filter, min_seeds: 3 }, candidates_total: 13, candidates: snowball.candidates.slice(0, 4) } satisfies SnowballOutput,
};

const json = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

// Plays the host for every frame on the page. The page's address can end in
// #dark, #open or #dark-open: dark theme, and views that start open.
// #open-press0 also presses the first count that opens a list.
// #open-group2 shows the second group of the grouped view.
// #open-act0 presses the first card button that opens something under its card.
const HOST_SCRIPT = `
  const flags = location.hash.slice(1).split("-");
  const stacked = document.body.classList.contains("stacked");
  for (const page of PAGES) {
    const frame = document.createElement("iframe");
    frame.title = page.name;
    // A frame takes its light or dark preference from the colour scheme of the element that embeds it
    frame.style.colorScheme = flags.includes("dark") ? "dark" : "light";
    frame.srcdoc = flags.includes("open") ? page.html.replace("<html", '<html data-views-start="open"') : page.html;
    document.body.appendChild(frame);
    const send = (message) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
    window.addEventListener("message", (event) => {
      const m = event.data;
      if (event.source !== frame.contentWindow || !m || m.jsonrpc !== "2.0") return;
      if (m.method === "ui/initialize") {
        send({ id: m.id, result: {
          protocolVersion: m.params.protocolVersion,
          hostInfo: { name: "preview", version: "1.0.0" },
          hostCapabilities: { serverTools: {}, openLinks: {} },
          hostContext: {},
        } });
      } else if (m.method === "ui/notifications/initialized") {
        send({ method: "ui/notifications/tool-input", params: { arguments: page.args } });
        send({ method: "ui/notifications/tool-result", params: { content: [{ type: "text", text: "preview" }], structuredContent: page.data } });
        // A still picture taken part-way through a transition shows neither state, so stills get none
        if (flags.some((f) => /^(press|group|act)\\d+$/.test(f))) frame.contentDocument.head.insertAdjacentHTML("beforeend", "<style>* { transition: none !important; }</style>");
        // #press0, #press1…: press the view's nth count that opens a list, for a picture of the list open
        const press = flags.find((f) => /^press\\d+$/.test(f));
        if (press) setTimeout(() => frame.contentDocument.querySelectorAll(".badge-button")[Number(press.slice(5))]?.click(), 400);
        // #act0, #act1…: press the view's nth card button that opens something under the card, such as a dataset's files
        const act = flags.find((f) => /^act\\d+$/.test(f));
        if (act) setTimeout(() => frame.contentDocument.querySelectorAll(".card-actions button[aria-expanded]")[Number(act.slice(3))]?.click(), 400);
        // #hover: put the pointer on a dot of the grouped view's map, for a picture of its label
        if (flags.includes("hover")) setTimeout(() => {
          const dots = frame.contentDocument.querySelectorAll(".map-dot");
          const dot = dots[Math.floor(dots.length / 3)];
          if (!dot) return;
          const box = dot.getBoundingClientRect();
          dot.ownerSVGElement.dispatchEvent(new frame.contentWindow.PointerEvent("pointermove", { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true }));
        }, 700);
        // #group1, #group2…: show that group in the grouped view
        const pick = flags.find((f) => /^group\\d+$/.test(f));
        if (pick) setTimeout(() => frame.contentDocument.querySelectorAll('[aria-label="Group shown"] button')[Number(pick.slice(5))]?.click(), 400);
      } else if (m.method === "ui/notifications/size-changed") {
        // As a host does: the frame is as tall as the view says it is
        if (m.params && m.params.height) frame.dataset.height = String(Math.ceil(m.params.height));
        if (stacked && m.params && m.params.height) frame.style.height = m.params.height + "px";
      } else if (m.method === "tools/call" && REPLIES[m.params.name]) {
        // What a view fetches for itself: the same made-up data, so the lists it opens in place can be looked at
        send({ id: m.id, result: { content: [{ type: "text", text: "preview" }], structuredContent: REPLIES[m.params.name] } });
      } else if (m.id !== undefined && m.method) {
        send({ id: m.id, result: { isError: true, content: [{ type: "text", text: "This is a preview: there is no server to ask." }] } });
      }
    });
  }
`;

function writePage(file: string, title: string, names: string[], stacked: boolean): void {
  const pages = names.map((name) => {
    const { view, data } = PAGES[name];
    return { name, html: readFileSync(join(UI, `${view}.html`), "utf8"), data, args: ARGS[name] ?? {} };
  });
  const pageHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Preview: ${title}</title>
<style>
  html, body { margin: 0; height: 100%; background: #888; }
  iframe { display: block; width: 100%; height: 100%; border: 0; }
  body.stacked { height: auto; max-width: 760px; margin: 0 auto; padding: 12px; background: #e9e6df; }
  body.stacked iframe { height: 60px; margin-bottom: 10px; border-radius: 8px; }
</style>
</head>
<body${stacked ? ' class="stacked"' : ""}>
<script>
  const PAGES = ${json(pages)};
  const REPLIES = ${json(REPLIES)};
${HOST_SCRIPT}
</script>
</body>
</html>
`;
  writeFileSync(join(OUT, file), pageHtml);
}

mkdirSync(OUT, { recursive: true });
for (const name of Object.keys(PAGES)) writePage(`${name}.html`, name, [name], false);
// Every view in one column, each frame as tall as its view asks, the way a
// conversation stacks them. This is the page for checking the folded labels.
writePage("all.html", "all views", Object.keys(PAGES), true);
console.log(`${Object.keys(PAGES).length} preview pages and all.html in ${OUT}/`);
