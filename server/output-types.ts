// The structured data each tool returns alongside its text. The views are
// type-checked against these, so a field renamed here is caught at build time.

/** A link to full text through a library: LibKey, or the link resolver the installation names. */
export interface FullTextLink {
  url: string;
  /** What the destination is called, e.g. "LibKey" or "Example University Library" */
  via: string;
}

export interface PaperAuthor {
  /** Semantic Scholar author ID; null when the author has no profile */
  id: string | null;
  name: string;
}

/** One paper, as lists and cards show it. */
export interface PaperOutput {
  /** Semantic Scholar paper ID: 40 hexadecimal characters */
  id: string;
  corpus_id: number | null;
  title: string;
  authors: PaperAuthor[];
  year: number | null;
  /** YYYY-MM-DD when Semantic Scholar knows the day */
  publication_date: string | null;
  /** Journal or conference name */
  venue: string | null;
  /** "journal" or "conference", when the venue is one Semantic Scholar knows */
  venue_type: string | null;
  volume: string | null;
  pages: string | null;
  /** Semantic Scholar's publication types, e.g. JournalArticle, Review, Conference */
  types: string[];
  fields_of_study: string[];
  citation_count: number;
  /** Citations in which this paper strongly shaped the citing one; null when not asked for */
  influential_citation_count: number | null;
  reference_count: number | null;
  doi: string | null;
  arxiv: string | null;
  pmid: string | null;
  pmcid: string | null;
  /** The paper's page on semanticscholar.org */
  url: string;
  open_access: boolean;
  /** An open-access PDF, when Semantic Scholar knows one */
  pdf_url: string | null;
  /** Full text through a library. Null when the paper has no DOI, or links are off. */
  full_text: FullTextLink | null;
  /** Semantic Scholar's one-sentence machine summary */
  tldr: string | null;
  /** In a list, a long abstract is cut short; one paper on its own carries all of it, and so does an export */
  abstract: string | null;
  abstract_truncated: boolean;
}

/** One paper with everything Semantic Scholar holds about it. */
export interface PaperDetailOutput extends PaperOutput {
  /** Every identifier Semantic Scholar has for the paper, e.g. { name: "DBLP", value: "conf/nips/..." } */
  external_ids: { name: string; value: string }[];
  /** Fields of study with where each came from: "external" or Semantic Scholar's own model */
  s2_fields_of_study: { category: string; source: string }[];
  /** Semantic Scholar's own BibTeX entry for the paper */
  bibtex: string | null;
  /** "fulltext", "abstract" or "none": how much of the paper's text Semantic Scholar holds */
  text_availability: string | null;
  /** The licence of the open-access copy, e.g. "CCBY" */
  license: string | null;
  /** For a title match: the title that was looked up, and how well it matched */
  matched: { query: string; score: number | null } | null;
}

/** Where a page sits in a list paged by offset. Offsets count from 0. */
export interface OffsetPage {
  /** Null when Semantic Scholar does not say how many there are */
  total: number | null;
  offset: number;
  /** Items on this page */
  count: number;
  /** Items asked for per page */
  limit: number;
  /** The `offset` for the next page, or null on the last page */
  next: number | null;
}

/** Filters a search was run with, as label and value, e.g. { label: "Year", value: "2020-2024" } */
export interface FilterNote {
  label: string;
  value: string;
}

export interface PaperSearchOutput {
  query: string;
  filters: FilterNote[];
  page: OffsetPage;
  papers: PaperOutput[];
}

export interface BulkSearchOutput {
  query: string;
  filters: FilterNote[];
  sort: string;
  /** Papers matching the query, which may be millions */
  total: number;
  /** Semantic Scholar hands the matches over in batches of up to 1,000; this is how many the current batch holds */
  batch_size: number;
  /** Where this page starts within the batch, and how many papers it holds */
  offset: number;
  count: number;
  /** The `token` and `offset` that fetch the next page; null when there are no more */
  next: { token: string | null; offset: number } | null;
  papers: PaperOutput[];
}

export interface PaperBatchOutput {
  papers: PaperOutput[];
  /** IDs asked for that Semantic Scholar does not know */
  not_found: string[];
}

export interface AutocompleteOutput {
  query: string;
  matches: { id: string; title: string; authors_year: string | null; url: string }[];
}

/** One passage in which a paper is cited, with what the citation is for. */
export interface CitationContext {
  text: string;
  /** Any of: background, methodology, result */
  intents: string[];
}

/** One citation: the paper at the other end, and what Semantic Scholar read from the citing text. */
export interface CitationOutput {
  paper: PaperOutput;
  /** True when the cited paper strongly shaped the citing one */
  influential: boolean;
  intents: string[];
  contexts: CitationContext[];
}

export interface CitationsOutput {
  /** citations: papers that cite the paper. references: papers it cites. */
  direction: "citations" | "references";
  /** The paper whose citations or references these are */
  paper: Pick<PaperOutput, "id" | "title" | "year" | "citation_count" | "influential_citation_count" | "reference_count" | "url">;
  page: OffsetPage;
  /** The filters applied to this page, after it was fetched */
  filter: { intent: string | null; influential_only: boolean };
  /** How many were fetched for this page, before the filters */
  fetched: number;
  /** Among those fetched: how many carry each intent, are influential, and have any citing text */
  counts: { background: number; methodology: number; result: number; influential: number; with_context: number };
  /** True when the references came back empty because the publisher withholds them from Semantic Scholar */
  withheld?: boolean;
  citations: CitationOutput[];
}

export interface AuthorOutput {
  id: string;
  name: string;
  affiliations: string[];
  homepage: string | null;
  /** The author's page on semanticscholar.org */
  url: string;
  paper_count: number;
  citation_count: number;
  h_index: number;
  orcid: string | null;
  dblp: string | null;
}

export interface AuthorSearchOutput {
  query: string;
  page: OffsetPage;
  authors: AuthorOutput[];
}

export interface AuthorBatchOutput {
  authors: AuthorOutput[];
  not_found: string[];
}

export interface PaperAuthorsOutput {
  paper: { id: string; title: string | null };
  page: OffsetPage;
  authors: AuthorOutput[];
}

export interface AuthorPapersOutput {
  author: { id: string; name: string | null; paper_count: number | null };
  page: OffsetPage;
  papers: PaperOutput[];
}

/** A paper used to steer recommendations. */
export interface SeedPaper {
  id: string;
  title: string | null;
  year: number | null;
}

export interface RecommendationsOutput {
  /** paper: similar to one paper. lists: steered by papers to move towards and away from. */
  mode: "paper" | "lists";
  /** For one paper: the pool searched, "recent" or "all-cs" */
  pool: string | null;
  positive: SeedPaper[];
  negative: SeedPaper[];
  papers: PaperOutput[];
}

export interface SnippetOutput {
  text: string;
  /** Where in the paper the passage is from: title, abstract or body */
  kind: string | null;
  /** The heading of the section it sits in */
  section: string | null;
  /** How well it matches the query, 0 to 1 */
  score: number | null;
}

/** The passages found in one paper. */
export interface SnippetGroup {
  /** "CorpusId:123", which every tool taking a paper ID accepts */
  id: string;
  corpus_id: string;
  title: string;
  authors: string[];
  url: string;
  /** The licence and open-access status of the copy the passages are from */
  license: string | null;
  oa_status: string | null;
  snippets: SnippetOutput[];
}

export interface SnippetSearchOutput {
  query: string;
  filters: FilterNote[];
  /** Passages returned */
  count: number;
  /** Papers they come from, best passage first */
  groups: SnippetGroup[];
}

export interface ExportOutput {
  format: "ris" | "bibtex" | "csv";
  filename: string;
  mime_type: string;
  content: string;
  records: number;
  abstracts: boolean;
  /** Repeats of a paper already in the file, left out */
  duplicates_removed: number;
  /** IDs asked for that Semantic Scholar does not know */
  not_found: string[];
  /** ISO date and time of the export */
  exported_at: string;
}

// ---------- Checking references ----------

// matched: found by its identifier. likely / possible: found by its title,
// with strong / partial agreement. not_found: nothing close enough.
// unchecked: not reached before the call ran out of time; ask again with it.
export type ReferenceStatus = "matched" | "likely" | "possible" | "not_found" | "unchecked" | "error";

export interface CheckedReference {
  /** Position in the list that was submitted, starting at the call's first_index */
  index: number;
  input: string;
  status: ReferenceStatus;
  /** How the paper was found; null when it was not */
  method: "s2_id" | "doi" | "arxiv" | "pmid" | "pmcid" | "corpus_id" | "title_match" | "search" | null;
  paper: PaperOutput | null;
  /** Share of the paper's title words that appear in the reference, 0-1 */
  title_similarity: number | null;
  /** The paper's title in Semantic Scholar carries a publisher's retraction or withdrawal note */
  title_says_retracted: boolean;
  notes: string[];
}

export interface CheckReferencesOutput {
  results: CheckedReference[];
  summary: {
    total: number;
    matched: number;
    likely: number;
    possible: number;
    not_found: number;
    unchecked: number;
    errors: number;
  };
}

/** One paper in a group: where it sits on the map and how typical of its group it is. */
export interface GroupedPaper {
  paper: PaperOutput;
  /** Place on the flat map, each from -1 to 1 */
  x: number;
  y: number;
  /** How close the paper is to the middle of its group: the cosine of the two vectors, 1 at the middle */
  centrality: number;
  /** How alike the paper and the seed paper are (cosine); null when no seed was given */
  seed_similarity: number | null;
}

export interface PaperGroup {
  /** 1 for the largest group, then by size */
  number: number;
  size: number;
  /** Words and phrases that set this group's titles apart from the others'. May be empty. */
  terms: string[];
  /** The fields of study most of its papers carry, with how many papers carry each */
  fields: { name: string; count: number }[];
  year_from: number | null;
  year_to: number | null;
  year_median: number | null;
  /** The middle of the group on the map */
  x: number;
  y: number;
  /** The mean of its papers' likeness to the seed paper; null when no seed was given */
  seed_similarity: number | null;
  /** The most typical paper first */
  papers: GroupedPaper[];
}

export interface ClusterPapersOutput {
  /** What was grouped: a search, papers named by ID, the papers citing or cited by a paper, or the most recent results */
  source: { kind: "search" | "ids" | "citations" | "references" | "last_results" | "none"; label: string };
  /** Papers gathered, with or without an embedding */
  considered: number;
  /** Papers held or matching beyond those gathered; 0 when all were taken */
  left_out: number;
  /** Papers placed in groups */
  placed: number;
  groups: PaperGroup[];
  /** The number of groups asked for; null when it was chosen here */
  groups_asked: number | null;
  /** The silhouette of the grouping, -1 to 1: near 0 the groups run into each other */
  separation: number;
  /** The share of the papers' differences the flat map keeps, 0 to 1 */
  map_kept: number;
  /** Papers Semantic Scholar has no embedding for, so they could not be placed */
  without_embedding: PaperOutput[];
  not_found: string[];
  /** The paper the others are compared with, when one was given */
  seed: { id: string; title: string; year: number | null; url: string; x: number; y: number; nearest_group: number; in_set: boolean } | null;
  /** Why the seed paper could not be used, when it could not */
  seed_problem: string | null;
}

// ---------- Datasets ----------

/** One dataset of a release: a set of files holding one kind of record for the whole corpus. */
export interface DatasetSummary {
  name: string;
  description: string;
  /** Semantic Scholar's documentation of the dataset: what the records hold, the licence, how to cite */
  readme: string | null;
}

export interface DatasetListOutput {
  /** The release shown, as its date: YYYY-MM-DD */
  release: string;
  /** The newest release; null when the list of releases could not be read */
  latest: string | null;
  /** Every release, the newest first */
  releases: string[];
  /** Semantic Scholar's note on the release as a whole: terms of use */
  readme: string | null;
  datasets: DatasetSummary[];
}

/** One file to download. */
export interface DatasetFile {
  /** The file's name, taken from its link */
  name: string;
  /** A link that works for a few days, then must be asked for again */
  url: string;
  /** The file's size; null when it could not be read */
  bytes: number | null;
}

export interface DatasetFilesOutput {
  release: string;
  dataset: string;
  description: string;
  readme: string | null;
  files: DatasetFile[];
  /** The size of all the files; null unless every file's size is known */
  total_bytes: number | null;
  /** When the first of the links stops working (ISO date and time); null when the links do not say */
  expires_at: string | null;
  /** When the links were fetched (ISO date and time) */
  fetched_at: string;
}

/** The changes from one release to the next. */
export interface DatasetUpdateStep {
  from_release: string;
  to_release: string;
  /** Files of records to add, or to put in place of the record with the same key */
  update_files: DatasetFile[];
  /** Files of records to remove */
  delete_files: DatasetFile[];
}

export interface DatasetUpdatesOutput {
  dataset: string;
  start_release: string;
  end_release: string;
  /** One step per release in between, in the order they are to be applied */
  steps: DatasetUpdateStep[];
  /** Files in all the steps together */
  file_count: number;
  /** The size of all the files; null unless every file's size is known */
  total_bytes: number | null;
  expires_at: string | null;
  fetched_at: string;
}

/** One link between a candidate paper and a seed. */
export interface SnowballLink {
  /** The seed's number in `seeds`, counted from 1 */
  seed: number;
  /** cited_by_seed: the paper is in the seed's reference list. cites_seed: the paper cites the seed. */
  kind: "cited_by_seed" | "cites_seed";
  /** Whether Semantic Scholar judges the cited paper to have strongly shaped the citing one */
  influential: boolean;
  /** What the citation is for: background, methodology, result. Empty when Semantic Scholar has not read the citing text. */
  intents: string[];
}

/** A paper found by snowballing, with how it is linked to the seeds. */
export interface SnowballCandidate {
  paper: PaperOutput;
  /** How many different seeds it is linked to */
  seeds: number;
  /** How many seeds cite it */
  cited_by_seeds: number;
  /** How many seeds it cites */
  cites_seeds: number;
  influential_links: number;
  links: SnowballLink[];
}

export interface SnowballSeed {
  number: number;
  id: string;
  title: string;
  year: number | null;
  url: string;
  citation_count: number;
  reference_count: number | null;
  /** waiting: not reached before the call ran out of time. failed: Semantic Scholar would not give its links. */
  state: "read" | "waiting" | "failed";
  /** References read that point to a paper; null when references were not asked for or not read */
  references_read: number | null;
  /** References Semantic Scholar lists without a paper to point to */
  references_unmatched: number;
  /** True when the publisher does not let Semantic Scholar give out the reference list, so none could be read */
  references_withheld: boolean;
  /** Citing papers read; null when citations were not asked for or not read */
  citations_read: number | null;
  /** True when the seed has more citing papers than were read: the newest are the ones read */
  citations_cut: boolean;
  /** How many of the other seeds it cites or is cited by */
  linked_seeds: number;
  problem: string | null;
}

export interface SnowballOutput {
  /** backward: the papers the seeds cite. forward: the papers that cite the seeds. */
  direction: "both" | "backward" | "forward";
  /** Where the seeds came from: named by ID, or the most recent list of papers */
  seeds_from: "ids" | "last_results" | "none";
  seeds: SnowballSeed[];
  /** Seed IDs Semantic Scholar does not know */
  not_found: string[];
  /** Seeds not read yet; calling again with the same arguments carries on */
  waiting: number;
  citations_per_seed: number;
  filter: { year: string | null; intent: string | null; influential_only: boolean; min_seeds: number };
  /** Candidates that pass the filters, of which `candidates` holds the most connected */
  candidates_total: number;
  /** How many candidates are linked to each number of seeds, most seeds first; min_seeds is not applied here */
  by_seeds: { seeds: number; papers: number }[];
  candidates: SnowballCandidate[];
}
