import type { ComponentChildren } from "preact";
import type { PaperOutput } from "../../../server/output-types";
import { doiUrl, formatAuthors, formatNumber } from "../utils/format";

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
}

export function PaperCard({ paper, selected, onToggle, selectionFull, marks, children, actions }: PaperCardProps) {
  const fullText = paper.full_text;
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
          <span class="badge badge-metric">
            <span class="metric-label">Citations</span>
            {formatNumber(paper.citation_count)}
          </span>
        )}
        {paper.id && paper.influential_citation_count != null && paper.influential_citation_count > 0 && (
          <span class="badge badge-metric" title="Citations in which this paper strongly shaped the citing one">
            <span class="metric-label">Influential</span>
            {formatNumber(paper.influential_citation_count)}
          </span>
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
    </div>
  );
}
