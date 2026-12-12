import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { CitationsOutput, PaperOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
// CitationList shows PaperCards and a PaperCard can open a CitationList: the two refer to each other on purpose
import { CitationList, MOST } from "./CitationList";
import { MetricBadge } from "./MetricBadge";
import { doiUrl, formatAuthors } from "../utils/format";
import { useLoader } from "../utils/loader";

/** Citations fetched when a card's count is pressed */
const FIRST_FETCH = 50;

interface PaperCardProps {
  paper: PaperOutput;
  /** Whether the paper is ticked for export. The checkbox shows only when onToggle is given. */
  selected?: boolean;
  onToggle?: () => void;
  /** True when the selection is full, so an unticked paper cannot be added */
  selectionFull?: boolean;
  /** Badges placed first in the row of facts, e.g. a citation's intents */
  marks?: ComponentChildren;
  /** Shown under the card's own content, e.g. the passages that cite the paper */
  children?: ComponentChildren;
  /** Buttons at the foot of the card */
  actions?: ComponentChildren;
  /** Given when the card may open the paper's citations in place; left out for a card that already sits in such a list */
  ctx?: ShellContext;
}

export function PaperCard({ paper, selected, onToggle, selectionFull, marks, children, actions, ctx }: PaperCardProps) {
  const fullText = paper.full_text;
  const [open, setOpen] = useState<"citations" | "influential" | null>(null);
  const cites = useLoader<CitationsOutput>(ctx, "paper_citations");
  const canOpen = Boolean(ctx?.callTool) && Boolean(paper.id) && paper.citation_count > 0;
  const toggle = (which: "citations" | "influential") => {
    if (open === which) {
      setOpen(null);
      return;
    }
    setOpen(which);
    // Influential citations are picked out of those fetched, so fetch as many as one request allows
    const want = which === "influential" ? MOST : FIRST_FETCH;
    const have = cites.data;
    if (!have || (have.page.limit < want && have.page.next !== null)) void cites.load({ paper_id: paper.id, limit: want, offset: 0 });
  };
  return (
    <div class={`card${onToggle ? " card-selectable" : ""}${selected ? " card-selected" : ""}`}>
      {onToggle && (
        <input
          type="checkbox"
          class="card-check"
          checked={Boolean(selected)}
          disabled={!selected && selectionFull}
          onChange={onToggle}
          aria-label={`Select: ${paper.title}`}
        />
      )}
      <div class="card-title">
        {paper.url ? (
          <a href={paper.url} target="_blank" rel="noopener noreferrer" title="This paper on semanticscholar.org">
            {paper.title}
          </a>
        ) : (
          paper.title
        )}
      </div>
      <div class="card-meta">
        {formatAuthors(paper)}
        {paper.year && <> &middot; {paper.year}</>}
        {paper.venue && <> &middot; {paper.venue}</>}
      </div>
      <div class="metric-row">
        {marks}
        {/* A paper outside the corpus has no counts: a zero would read as a fact */}
        {paper.id && (
          <MetricBadge
            label="Citations"
            value={paper.citation_count}
            onClick={canOpen ? () => toggle("citations") : undefined}
            open={open === "citations"}
            title={canOpen ? "Show the papers that cite this one, and what for" : undefined}
          />
        )}
        {paper.id && paper.influential_citation_count != null && paper.influential_citation_count > 0 && (
          <MetricBadge
            label="Influential"
            value={paper.influential_citation_count}
            onClick={canOpen ? () => toggle("influential") : undefined}
            open={open === "influential"}
            title={canOpen ? "Show the citing papers this one strongly shaped" : "Citations in which this paper strongly shaped the citing one"}
          />
        )}
        {paper.pdf_url ? (
          <a class="badge badge-green" href={paper.pdf_url} target="_blank" rel="noopener noreferrer" title="An open-access copy">
            Open PDF
          </a>
        ) : (
          paper.open_access && <span class="badge badge-green">Open access</span>
        )}
        {fullText && (
          <a class="text-link" href={fullText.url} target="_blank" rel="noopener noreferrer" title={`Full text through your library, via ${fullText.via}`}>
            Full text
          </a>
        )}
        {paper.doi && (
          <a class="text-link" href={doiUrl(paper.doi)} target="_blank" rel="noopener noreferrer" title={paper.doi}>
            DOI
          </a>
        )}
        {!paper.id && <span class="muted">Not in Semantic Scholar's corpus</span>}
      </div>
      {paper.tldr && (
        <p class="tldr">
          <span class="tldr-label" title="Semantic Scholar's one-sentence machine summary">TLDR</span>
          {paper.tldr}
        </p>
      )}
      {children}
      {paper.abstract && (
        <details class="expandable">
          <summary>Abstract</summary>
          <p class="card-abstract">
            {paper.abstract}
            {paper.abstract_truncated && <span class="muted"> (cut short here; exports carry all of it)</span>}
          </p>
        </details>
      )}
      {actions && <div class="card-actions">{actions}</div>}
      {open && ctx && (
        <div class="inline-panel">
          {cites.loading && !cites.data && <p class="muted" role="status">Fetching the papers that cite this one…</p>}
          {cites.error && <div class="notice" role="alert">The citations could not be fetched: {cites.error}</div>}
          {cites.data && (
            <CitationList
              key={open}
              data={cites.data}
              ctx={ctx}
              nested
              initialShow={open === "influential" ? "influential" : "all"}
              onNavigate={(changes) => void cites.load(changes, true)}
              busy={cites.loading}
              onClose={() => setOpen(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}
