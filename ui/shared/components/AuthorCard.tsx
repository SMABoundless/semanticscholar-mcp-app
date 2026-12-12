import type { ComponentChildren } from "preact";
import type { AuthorOutput } from "../../../server/output-types";
import { CopyButton } from "./CopyButton";
import { MetricBadge } from "./MetricBadge";

export function AuthorCard({ author, children }: { author: AuthorOutput; children?: ComponentChildren }) {
  return (
    <div class="card">
      <div class="card-title">
        {author.url ? <a href={author.url} target="_blank" rel="noopener noreferrer" title="This profile on semanticscholar.org">{author.name}</a> : author.name}
      </div>
      {author.affiliations.length > 0 && <div class="card-meta">{author.affiliations.join("; ")}</div>}
      <div class="metric-row">
        <MetricBadge label="h-index" value={author.h_index} />
        <MetricBadge label="Papers" value={author.paper_count} />
        <MetricBadge label="Citations" value={author.citation_count} />
      </div>
      <div class="card-meta id-row">
        <span>
          Author ID <code>{author.id}</code>
          {author.orcid && <> · <a href={`https://orcid.org/${author.orcid}`} target="_blank" rel="noopener noreferrer">ORCID {author.orcid}</a></>}
          {author.homepage && <> · <a href={author.homepage} target="_blank" rel="noopener noreferrer">Homepage</a></>}
        </span>
        <CopyButton text={author.id} label="ID" />
      </div>
      {children}
    </div>
  );
}

/** The caution every list of author profiles carries. */
export function ProfileNote() {
  return (
    <p class="muted table-note">
      Semantic Scholar builds author profiles automatically. One person's papers can be split across several profiles, and the counts cover a profile, not a person.
    </p>
  );
}
