import { render } from "preact";
import type { BulkSearchOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { FilterLine, ToggleRow } from "./shared/components/FilterLine";
import { PaperList } from "./shared/components/PaperList";
import { formatNumber } from "./shared/utils/format";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

const SORTS = [
  { sort: "citationCount:desc", label: "Most cited" },
  { sort: "publicationDate:desc", label: "Newest" },
  { sort: "publicationDate:asc", label: "Oldest" },
  { sort: "paperId:asc", label: "No ranking", title: "By paper ID: a stable order with no meaning" },
];

render(
  <AppShell<BulkSearchOutput> toolName="paper_search_bulk">
    {(data, ctx) => {
      const { navigate, busy } = ctx;
      const end = data.offset + data.count;
      // A page size is not sent back by the server; the count on a full page is it
      const size = Math.max(data.count, 1);
      return (
        <div class="results-container">
          <header class="results-header">
            <h2>{formatNumber(data.total)} papers</h2>
            <FilterLine filters={data.filters} extra={["Matches in titles and abstracts"]} />
            <code class="query-echo">{data.query}</code>
          </header>
          {navigate && data.total > 0 && (
            <ToggleRow
              label="Sort"
              busy={busy}
              onNavigate={navigate}
              options={SORTS.map((s) => ({ label: s.label, title: s.title, active: data.sort === s.sort, changes: { sort: s.sort, token: undefined, offset: 0 } }))}
            />
          )}
          <PaperList papers={data.papers} ctx={ctx} start={data.offset + 1} emptyMessage={data.total > 0 ? "No papers on this page." : "No papers found."}>
            {data.count > 0 && (data.offset > 0 || data.next) && (
              <div class="pagination">
                {navigate && (
                  <button disabled={busy || data.offset <= 0} onClick={() => navigate({ offset: Math.max(0, data.offset - size) })}>
                    Prev
                  </button>
                )}
                <span class="page-info">
                  {busy ? "Loading…" : `${formatNumber(data.offset + 1)}–${formatNumber(end)} of this batch of ${formatNumber(data.batch_size)}`}
                </span>
                {navigate && (
                  <button disabled={busy || !data.next} onClick={() => data.next && navigate({ token: data.next.token ?? undefined, offset: data.next.offset })}>
                    Next
                  </button>
                )}
              </div>
            )}
          </PaperList>
          {data.batch_size > data.count && (
            <p class="muted table-note">
              Semantic Scholar hands the matches over in batches of up to 1,000. All {formatNumber(data.batch_size)} papers of this batch are held for export:
              ask to “export those results” and the file holds the whole batch, not only this page.
            </p>
          )}
        </div>
      );
    }}
  </AppShell>,
  document.getElementById("app")!
);
