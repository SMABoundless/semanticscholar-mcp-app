import { render } from "preact";
import type { AuthorPapersOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { Pager } from "./shared/components/Pager";
import { PaperList } from "./shared/components/PaperList";
import { formatNumber } from "./shared/utils/format";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<AuthorPapersOutput> toolName="author_papers">
    {(data, ctx) => (
      <div class="results-container">
        <header class="results-header">
          <h2>Papers by {data.author.name ?? `author ${data.author.id}`}</h2>
          <p class="results-subtitle">
            {data.page.total != null ? `${formatNumber(data.page.total)} papers on this profile` : "Papers on this profile"} · author ID <code>{data.author.id}</code> · in Semantic Scholar's own order
          </p>
        </header>
        <PaperList papers={data.papers} ctx={ctx} start={data.page.offset + 1} emptyMessage={data.page.offset > 0 ? "No papers on this page." : "This profile lists no papers."}>
          <Pager page={data.page} onNavigate={ctx.navigate} busy={ctx.busy} />
        </PaperList>
      </div>
    )}
  </AppShell>,
  document.getElementById("app")!
);
