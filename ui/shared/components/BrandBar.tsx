/** The colour groups of the family style. Papers take the app's accent. */
export type Category = "works" | "authors" | "institutions" | "sources" | "topics" | "funders";

const CATEGORY_OF_TOOL: Record<string, { category: Category; label: string }> = {
  paper_search: { category: "works", label: "Papers" },
  paper_search_bulk: { category: "works", label: "Papers" },
  paper_batch: { category: "works", label: "Papers" },
  paper_match: { category: "works", label: "Paper" },
  paper_get: { category: "works", label: "Paper" },
  paper_autocomplete: { category: "works", label: "Titles" },
  paper_citations: { category: "funders", label: "Citations" },
  paper_references: { category: "funders", label: "References" },
  paper_authors: { category: "authors", label: "Authors" },
  author_search: { category: "authors", label: "Authors" },
  author_batch: { category: "authors", label: "Authors" },
  author_get: { category: "authors", label: "Author" },
  author_papers: { category: "authors", label: "Author's papers" },
  recommendations_for_paper: { category: "topics", label: "Similar papers" },
  recommendations_from_lists: { category: "topics", label: "Recommendations" },
  snippet_search: { category: "sources", label: "Passages" },
  check_references: { category: "sources", label: "References check" },
  cluster_papers: { category: "topics", label: "Groups" },
  snowball_papers: { category: "funders", label: "Snowball" },
  export_papers: { category: "works", label: "Export" },
  dataset_list: { category: "works", label: "Datasets" },
  dataset_files: { category: "works", label: "Dataset files" },
  dataset_updates: { category: "works", label: "Dataset updates" },
};

/** The kind of thing a tool's view shows, and its colour group. */
export function categoryOf(toolName: string, _data?: unknown): { category: Category; label: string } {
  return CATEGORY_OF_TOOL[toolName] ?? { category: "works", label: "Papers" };
}

/**
 * Where the data comes from, at the top of an open view. The kind of record
 * shown is on the fold strip above it. It deliberately carries no logo or
 * symbol, and no Semantic Scholar wordmark, so the app is not mistaken for theirs.
 */
export function BrandNote() {
  return (
    <p class="brand-note">
      Unofficial app · data from{" "}
      <a href="https://www.semanticscholar.org" target="_blank" rel="noopener noreferrer">Semantic Scholar</a>
    </p>
  );
}
