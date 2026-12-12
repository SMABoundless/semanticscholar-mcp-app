import { render } from "preact";
import type { PaperBatchOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { CopyButton } from "./shared/components/CopyButton";
import { PaperList } from "./shared/components/PaperList";
import { formatNumber } from "./shared/utils/format";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<PaperBatchOutput> toolName="paper_batch">
    {(data, ctx) => (
      <div class="results-container">
        <header class="results-header">
          <h2>{formatNumber(data.papers.length)} papers</h2>
          <p class="results-subtitle">Looked up by ID, in the order asked</p>
        </header>
        {data.not_found.length > 0 && (
          <div class="notice" role="status">
            Semantic Scholar does not know {data.not_found.length === 1 ? "this ID" : `these ${data.not_found.length} IDs`}:{" "}
            <code>{data.not_found.join(", ")}</code> <CopyButton text={data.not_found.join("\n")} />
          </div>
        )}
        <PaperList papers={data.papers} ctx={ctx} whole emptyMessage="None of the IDs is known to Semantic Scholar." />
      </div>
    )}
  </AppShell>,
  document.getElementById("app")!
);
