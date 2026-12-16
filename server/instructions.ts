// What every client reads on connecting. Kept short, as it costs context in
// every conversation; the detail is in each tool's description.

import {
  BATCH_MAX_PAPERS, CLUSTER_MAX_PAPERS, EXPORT_MAX_PAPERS, MAX_REFERENCES, RELEVANCE_SEARCH_REACH, SNOWBALL_MAX_SEEDS,
} from "./constants.js";

const num = (n: number): string => n.toLocaleString("en-US");

export const INSTRUCTIONS = `Semantic Scholar indexes 200M+ papers in every field, with the citations between them, author profiles and the text of open-access papers. A paper ID is a Semantic Scholar ID, a bare DOI, or "DOI:", "ARXIV:", "PMID:", "PMCID:", "CorpusId:" or "URL:" and a value. Requests go out about a second apart, so prefer one batch call to many single ones.
Find papers: paper_search ranks by relevance, in plain words, and reaches the first ${num(RELEVANCE_SEARCH_REACH)} results. paper_search_bulk takes boolean syntax and sorting, for collecting a whole set. snippet_search searches inside full texts. For a known title: paper_match, or paper_autocomplete from its first words.
Read papers: paper_get for one, paper_batch for up to ${BATCH_MAX_PAPERS} IDs. check_references confirms that up to ${MAX_REFERENCES} references exist and gives their correct details.
Citations: paper_citations lists what cites a paper and paper_references what it cites, each with the passages, purpose and influence of the citation. snowball_papers chases citations both ways from up to ${SNOWBALL_MAX_SEEDS} seed papers and ranks what it finds by how many seeds each is linked to.
Similar papers: recommendations_for_paper from one paper, recommendations_from_lists from wanted and unwanted examples. cluster_papers divides up to ${CLUSTER_MAX_PAPERS} papers into groups of similar ones.
Authors: author_search by name, author_get or author_batch by ID, author_papers for a profile's papers, paper_authors for a paper's authors. A common name returns many profiles; tell them apart by affiliation and paper count.
Files: export_papers writes RIS, BibTeX or CSV from the latest list, or up to ${EXPORT_MAX_PAPERS} papers by ID.
Whole-corpus data: dataset_list, dataset_files and dataset_updates describe the downloadable datasets and give links; the server downloads nothing, and file links need an API key.
Without an API key Semantic Scholar may refuse requests for a while. Say so when it happens; retrying at once does not help.`;
