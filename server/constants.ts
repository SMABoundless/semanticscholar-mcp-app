export const SERVER_NAME = "semanticscholar-mcp-app";
export const SERVER_VERSION = "0.8.0";

export const GRAPH_API = "https://api.semanticscholar.org/graph/v1";
export const RECOMMENDATIONS_API = "https://api.semanticscholar.org/recommendations/v1";
export const DATASETS_API = "https://api.semanticscholar.org/datasets/v1";

/** A key allows one request a second; requests are spaced this far apart. */
export const REQUEST_SPACING_MS = 1050;

/** How long one request to Semantic Scholar may take */
export const REQUEST_TIMEOUT_MS = 30_000;

export const DEFAULT_LIMIT = 10;
/** Most results one page of a relevance search, an author's papers or an author search holds */
export const MAX_LIMIT = 100;
/** Most results one page of a bulk search, a citation list or a snippet search holds */
export const MAX_BULK_LIMIT = 1000;
/** A relevance search reaches only this many results; the bulk search has no such limit */
export const RELEVANCE_SEARCH_REACH = 1000;
export const BATCH_MAX_PAPERS = 500;
export const BATCH_MAX_AUTHORS = 1000;
export const MAX_RECOMMENDATIONS = 500;
export const MAX_SEEDS = 100;

/** Most papers one export holds when they are named by ID. The views' selection limit is the same number. */
export const EXPORT_MAX_PAPERS = 500;
/** Papers are kept in memory so they can be exported without asking again: this many at most. */
export const SEEN_MAX_PAPERS = 2000;

// The fields asked for. Lists carry enough to show a card and export a
// citation; one paper on its own carries everything.
export const PAPER_LIST_FIELDS = [
  "paperId", "corpusId", "externalIds", "url", "title", "abstract", "venue", "publicationVenue", "year",
  "publicationDate", "publicationTypes", "journal", "authors", "citationCount", "influentialCitationCount",
  "referenceCount", "isOpenAccess", "openAccessPdf", "fieldsOfStudy", "tldr",
].join(",");

export const PAPER_DETAIL_FIELDS = `${PAPER_LIST_FIELDS},s2FieldsOfStudy,citationStyles,textAvailability`;

/** The bulk search and the recommendations service do not return tldr */
export const PAPER_BULK_FIELDS = PAPER_LIST_FIELDS.split(",").filter(f => f !== "tldr").join(",");

/** What is asked about each citation: the link itself, then the paper at the other end */
export const EDGE_FIELDS = `contexts,intents,contextsWithIntent,isInfluential,${PAPER_BULK_FIELDS}`;

export const AUTHOR_FIELDS = "authorId,externalIds,url,name,affiliations,homepage,paperCount,citationCount,hIndex";

export const SNIPPET_FIELDS = "snippet.text,snippet.snippetKind,snippet.section,snippet.annotations.sentences";

/** The three purposes Semantic Scholar sorts a citation into */
export const INTENTS = ["background", "methodology", "result"] as const;

export const BULK_SORTS = ["paperId:asc", "publicationDate:desc", "publicationDate:asc", "citationCount:desc", "citationCount:asc"] as const;

export const RECOMMENDATION_POOLS = ["recent", "all-cs"] as const;

export const EXPORT_FORMATS = ["ris", "bibtex", "csv"] as const;

// check_references accepts this many references in one call
export const MAX_REFERENCES = 50;
// A reference without an identifier costs one to three requests, about a
// second each. Hosts give up on a tool that takes too long (often a minute),
// so the check stops starting new look-ups after this long and reports the
// rest as not yet checked.
export const REFERENCE_CHECK_BUDGET_MS = 40_000;

// cluster_papers groups this many papers unless told otherwise, and this many at most
export const CLUSTER_DEFAULT_PAPERS = 200;
export const CLUSTER_MAX_PAPERS = 500;
/** The embedding field asked for: SPECTER2, not the older SPECTER the plain "embedding" field gives */
export const EMBEDDING_FIELD = "embedding.specter_v2";
/** Papers per request when embeddings are asked for: each is about 15 kB, and a reply may not exceed 10 MB */
export const EMBEDDING_BATCH = 250;
/** Embeddings are kept in memory so that regrouping the same papers asks for nothing: this many at most (about 3 kB each) */
export const VECTORS_HELD = 3000;

// The datasets: whole-corpus files for download
/** The list of releases is asked for once and kept this long; a release is added about once a week */
export const RELEASES_HELD_MS = 60 * 60 * 1000;
/** A file's size is read by asking its link for one byte. This many are asked at once, */
export const SIZE_PROBES_AT_ONCE = 16;
/** each waits this long at most, */
export const SIZE_PROBE_TIMEOUT_MS = 5000;
/** no new one starts after this long, */
export const SIZE_PROBE_BUDGET_MS = 8000;
/** and this many files at most are asked about. */
export const SIZE_PROBE_MAX_FILES = 240;

// snowball_papers: the papers a set of seeds cite and are cited by
export const SNOWBALL_MAX_SEEDS = 50;
/** Citing papers read for each seed unless told otherwise (the newest), and the most that can be asked for */
export const SNOWBALL_DEFAULT_CITATIONS = 1000;
export const SNOWBALL_MAX_CITATIONS = 5000;
/** Candidates given in full unless told otherwise, and at most: the same as one export holds */
export const SNOWBALL_DEFAULT_CANDIDATES = 100;
export const SNOWBALL_MAX_CANDIDATES = 500;
/** What is asked about each link when snowballing: enough to rank by, and no more, so 1,000 links come in about a second */
export const SNOWBALL_LINK_FIELDS = "paperId,year,citationCount,isInfluential,intents";
// A seed costs two requests or more, about a second each. Hosts give up on a
// tool that takes too long (often a minute), so no new seed is started after
// this long; the rest wait for the next call, which finds the ones already
// read in memory.
export const SNOWBALL_BUDGET_MS = 35_000;
/** A seed's links are kept this long, so carrying on, or asking again with a filter changed, reads nothing twice */
export const SNOWBALL_HELD_MS = 60 * 60 * 1000;
/** and this many links are kept at most (about 100 bytes each) */
export const SNOWBALL_LINKS_HELD = 300_000;
