import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { ExportOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { MAX_SELECTED, addSelected, allSelected, countSelected, removeSelected } from "../utils/selection";

type Format = ExportOutput["format"];
const FORMATS: { format: Format; label: string; title: string }[] = [
  { format: "ris", label: "RIS", title: "RIS: for Zotero, EndNote, Mendeley, Covidence or Rayyan" },
  { format: "bibtex", label: "BibTeX", title: "BibTeX: for LaTeX" },
  { format: "csv", label: "CSV", title: "CSV: for a spreadsheet" },
];

type Outcome =
  | { kind: "saved"; label: string; file: ExportOutput }
  | { kind: "unsaved"; label: string; file: ExportOutput }
  | { kind: "error"; message: string };

interface SelectionBarProps {
  /** IDs of the papers on the page being shown */
  pageIds: string[];
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  ctx: ShellContext;
  /** What the select button says; "Select page" and "Unselect page" when not given */
  selectLabel?: string;
  unselectLabel?: string;
  /** Buttons of the view's own that act on the ticked papers, placed after "Clear" */
  extra?: ComponentChildren;
}

/**
 * The row above a list of papers: how many are ticked, buttons to tick or
 * untick the page, and buttons that export the ticked papers as a file.
 * The file is made by the export tool, then handed to the host to save.
 */
export function SelectionBar({ pageIds: rawIds, selected, onChange, ctx, selectLabel, unselectLabel, extra }: SelectionBarProps) {
  const [working, setWorking] = useState<Format | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // One paper can sit in two rows of a list; count it once
  const pageIds = [...new Set(rawIds.filter(Boolean))];
  const pageTicked = allSelected(selected, pageIds);
  const onPage = countSelected(selected, pageIds);
  const elsewhere = selected.size - onPage;
  const full = selected.size >= MAX_SELECTED;
  const none = selected.size === 0;
  const ids = [...selected];

  const exportAs = async (format: Format, label: string) => {
    if (!ctx.callTool || none || working) return;
    setWorking(format);
    setOutcome(null);
    const result = await ctx.callTool<ExportOutput>("export_papers", { format, paper_ids: ids, include_file: false });
    if (!result.data || result.data.records === 0) {
      setOutcome({ kind: "error", message: result.error ?? "The export came back empty." });
    } else {
      const file = result.data;
      const saved = await ctx.download({ filename: file.filename, mimeType: file.mime_type, text: file.content });
      setOutcome({ kind: saved ? "saved" : "unsaved", label, file });
    }
    setWorking(null);
  };

  return (
    <div class="selection-bar">
      <div class="selection-row">
        <span class="selection-count" role="status">
          {selected.size} selected
          {elsewhere > 0 && <span class="muted"> ({elsewhere} not shown here)</span>}
        </span>
        <button
          type="button"
          class="copy-button"
          onClick={() => onChange(pageTicked ? removeSelected(selected, pageIds) : addSelected(selected, pageIds))}
          disabled={pageIds.length === 0 || (!pageTicked && full)}
        >
          {pageTicked ? unselectLabel ?? "Unselect page" : selectLabel ?? "Select page"}
        </button>
        {!none && (
          <button type="button" class="copy-button" onClick={() => onChange(new Set())}>
            Clear
          </button>
        )}
        {extra}
        <span class="selection-spacer" />
        {!none && <CopyButton text={ids.join("\n")} label="IDs" />}
        {ctx.callTool &&
          FORMATS.map(({ format, label, title }) => (
            <button
              key={format}
              type="button"
              class="export-button"
              title={title}
              aria-label={`Export the selected papers as ${label}`}
              disabled={none || working != null}
              onClick={() => exportAs(format, label)}
            >
              {working === format ? "Exporting…" : label}
            </button>
          ))}
      </div>

      {full && <p class="muted selection-note">{MAX_SELECTED} papers is the most one export holds.</p>}
      {!ctx.callTool && !none && (
        <p class="muted selection-note">
          This host does not let the view export. Copy the IDs and ask for them to be exported.
        </p>
      )}

      {outcome?.kind === "saved" && (
        <p class="selection-note selection-done" role="status">
          Saved {outcome.file.records} record{outcome.file.records === 1 ? "" : "s"} as {outcome.label} (<code>{outcome.file.filename}</code>).
          {outcome.file.duplicates_removed > 0 && ` ${outcome.file.duplicates_removed} repeated record${outcome.file.duplicates_removed === 1 ? "" : "s"} removed.`}
          {outcome.file.not_found.length > 0 && ` Not found: ${outcome.file.not_found.join(", ")}.`}
        </p>
      )}
      {outcome?.kind === "unsaved" && (
        <div class="notice" role="status">
          The {outcome.label} file is ready ({outcome.file.records} record{outcome.file.records === 1 ? "" : "s"}) but could not be saved from here.
          Copy its text and paste it into a new file named <code>{outcome.file.filename}</code>.{" "}
          <CopyButton text={outcome.file.content} label="file text" />
        </div>
      )}
      {outcome?.kind === "error" && (
        <div class="notice" role="alert">The export failed: {outcome.message}</div>
      )}
    </div>
  );
}
