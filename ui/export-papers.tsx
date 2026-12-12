import { render } from "preact";
import { useState } from "preact/hooks";
import type { ExportOutput } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { MetricBadge } from "./shared/components/MetricBadge";
import { CopyButton } from "./shared/components/CopyButton";
import { formatNumber } from "./shared/utils/format";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

const LABEL: Record<ExportOutput["format"], string> = { ris: "RIS", bibtex: "BibTeX", csv: "CSV" };
const OPENS_IN: Record<ExportOutput["format"], string> = {
  ris: "Zotero, EndNote, Mendeley, Covidence or Rayyan",
  bibtex: "LaTeX and BibTeX-based tools",
  csv: "a spreadsheet",
};

/** Lines of the file shown before "Show all" */
const PREVIEW_LINES = 40;

function ExportView({ data, ctx }: { data: ExportOutput; ctx: ShellContext }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [showAll, setShowAll] = useState(false);

  if (data.records === 0) {
    return (
      <div class="empty-state">
        <p>Nothing to export. Run a search first, or select papers in a list.</p>
        {data.not_found.length > 0 && <p class="muted">Not known to Semantic Scholar: {data.not_found.join(", ")}</p>}
      </div>
    );
  }

  const save = async () => {
    setState("saving");
    const ok = await ctx.download({ filename: data.filename, mimeType: data.mime_type, text: data.content });
    setState(ok ? "saved" : "failed");
  };

  const lines = data.content.split(/\r?\n/);
  const preview = showAll ? data.content : lines.slice(0, PREVIEW_LINES).join("\n");

  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{LABEL[data.format]} export: {formatNumber(data.records)} record{data.records === 1 ? "" : "s"}</h2>
        <p class="results-subtitle">
          <code>{data.filename}</code> · for {OPENS_IN[data.format]} · exported {data.exported_at.slice(0, 10)}
          {data.abstracts ? " · with abstracts" : " · without abstracts"}
        </p>
      </header>

      <section class="metrics-row">
        <MetricBadge label="In the file" value={data.records} />
        {data.duplicates_removed > 0 && <MetricBadge label="Repeats removed" value={data.duplicates_removed} />}
        {data.not_found.length > 0 && <MetricBadge label="Not found" value={data.not_found.length} />}
      </section>

      <div class="button-row">
        <button type="button" class="primary-button" onClick={save} disabled={state === "saving"}>
          {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Download file"}
        </button>
        <CopyButton text={data.content} label="file text" />
      </div>
      {state === "failed" && (
        <div class="notice" role="status">
          The file could not be saved from here. Use "Copy file text" and paste it into a new file named <code>{data.filename}</code>.
        </div>
      )}
      {data.not_found.length > 0 && (
        <p class="muted table-note">Not known to Semantic Scholar, so not in the file: {data.not_found.join(", ")}</p>
      )}

      <section class="detail-section">
        <h3>File preview</h3>
        <pre class="file-preview">{preview}</pre>
        {!showAll && lines.length > PREVIEW_LINES && (
          <button type="button" class="copy-button" onClick={() => setShowAll(true)}>
            Show all {formatNumber(lines.length)} lines
          </button>
        )}
      </section>
    </div>
  );
}

render(
  <AppShell<ExportOutput> toolName="export_papers">{(data, ctx) => <ExportView data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
