import { render } from "preact";
import type { PaperSearchOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { FilterLine, ToggleRow } from "./shared/components/FilterLine";
import { Pager } from "./shared/components/Pager";
import { PaperList } from "./shared/components/PaperList";
import { formatNumber } from "./shared/utils/format";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<PaperSearchOutput> toolName="paper_search">
    {(data, ctx) => {
      const openOnly = data.filters.some((f) => f.label === "Open-access PDF only");
      return (
        <div class="results-container">
          <header class="results-header">
            <h2>{formatNumber(data.page.total)} papers</h2>
            <FilterLine filters={data.filters} extra={["Relevance order", (data.page.total ?? 0) > 1000 && "the first 1,000 can be reached"]} />
          </header>
          {ctx.navigate && (data.papers.length > 0 || openOnly) && (
            <ToggleRow
              label="Filter"
              busy={ctx.busy}
              onNavigate={ctx.navigate}
              options={[{ label: "Open-access PDF only", active: openOnly, changes: { open_access_pdf: !openOnly, offset: 0 } }]}
            />
          )}
          <PaperList papers={data.papers} ctx={ctx} start={data.page.offset + 1} emptyMessage={data.page.offset > 0 ? "No papers on this page." : "No papers found."}>
            <Pager page={data.page} onNavigate={ctx.navigate} busy={ctx.busy} />
          </PaperList>
        </div>
      );
    }}
  </AppShell>,
  document.getElementById("app")!
);
