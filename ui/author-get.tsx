import { render } from "preact";
import type { AuthorOutput, AuthorPapersOutput } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { ProfileNote } from "./shared/components/AuthorCard";
import { CopyButton } from "./shared/components/CopyButton";
import { MetricBadge } from "./shared/components/MetricBadge";
import { Pager } from "./shared/components/Pager";
import { PaperList } from "./shared/components/PaperList";
import { useLoader } from "./shared/utils/loader";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

/** The profile's papers, opened in place and fetched only when asked for. */
function Papers({ author, ctx }: { author: AuthorOutput; ctx: ShellContext }) {
  const papers = useLoader<AuthorPapersOutput>(ctx, "author_papers");
  if (!ctx.callTool || author.paper_count === 0) return null;
  return (
    <section class="detail-section">
      <h3>Papers</h3>
      {!papers.data && (
        <div class="button-row">
          <button type="button" class="copy-button" disabled={papers.loading} onClick={() => void papers.load({ author_id: author.id, limit: 25 })}>
            {papers.loading ? "Fetching…" : "Show this profile's papers"}
          </button>
        </div>
      )}
      {papers.error && <div class="notice" role="alert">The papers could not be fetched: {papers.error}</div>}
      {papers.data && (
        <PaperList papers={papers.data.papers} ctx={ctx} start={papers.data.page.offset + 1} emptyMessage="No papers on this page.">
          <Pager page={papers.data.page} onNavigate={(changes) => void papers.load(changes, true)} busy={papers.loading} />
        </PaperList>
      )}
    </section>
  );
}

function AuthorDetail({ author, ctx }: { author: AuthorOutput; ctx: ShellContext }) {
  return (
    <div class="detail-container">
      <h1 class="detail-title">{author.name}</h1>
      {author.affiliations.length > 0 && <p class="results-subtitle">{author.affiliations.join("; ")}</p>}
      <section class="metrics-row">
        <MetricBadge label="h-index" value={author.h_index} />
        <MetricBadge label="Papers" value={author.paper_count} />
        <MetricBadge label="Citations" value={author.citation_count} />
      </section>
      <section class="detail-section">
        <h3>Links</h3>
        <ul class="plain-list">
          <li class="id-row">
            <span>Author ID <code>{author.id}</code> · <a href={author.url} target="_blank" rel="noopener noreferrer">View on semanticscholar.org</a></span>
            <CopyButton text={author.id} label="ID" />
          </li>
          {author.orcid && (
            <li class="id-row">
              <span>ORCID <a href={`https://orcid.org/${author.orcid}`} target="_blank" rel="noopener noreferrer" class="external-link">{author.orcid}</a></span>
              <CopyButton text={author.orcid} label="ORCID" />
            </li>
          )}
          {author.homepage && (
            <li class="id-row"><a href={author.homepage} target="_blank" rel="noopener noreferrer" class="external-link">{author.homepage}</a></li>
          )}
          {author.dblp && <li class="id-row"><span>DBLP name <code>{author.dblp}</code></span></li>}
        </ul>
        <ProfileNote />
      </section>
      <Papers author={author} ctx={ctx} />
    </div>
  );
}

render(
  <AppShell<AuthorOutput> toolName="author_get">{(data, ctx) => <AuthorDetail author={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
