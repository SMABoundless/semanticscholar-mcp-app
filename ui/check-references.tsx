import { render } from "preact";
import { useState } from "preact/hooks";
import type { CheckReferencesOutput, CheckedReference, ReferenceStatus } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { CopyButton } from "./shared/components/CopyButton";
import { MetricBadge } from "./shared/components/MetricBadge";
import { SelectionBar } from "./shared/components/SelectionBar";
import { doiUrl, formatAuthors, formatNumber } from "./shared/utils/format";
import { confidentPaperIds, mergeChecked, summaryOf } from "./shared/utils/references";
import { MAX_SELECTED, toggleSelected } from "./shared/utils/selection";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

const STATUS: Record<ReferenceStatus, { label: string; cls: string }> = {
  matched: { label: "Found", cls: "status-good" },
  likely: { label: "Likely match", cls: "status-good" },
  possible: { label: "Possible match · check it", cls: "status-warn" },
  not_found: { label: "Not found", cls: "status-bad" },
  unchecked: { label: "Not checked yet", cls: "status-warn" },
  error: { label: "Could not be checked", cls: "status-bad" },
};

const METHOD: Record<NonNullable<CheckedReference["method"]>, string> = {
  s2_id: "by Semantic Scholar ID",
  doi: "by DOI",
  arxiv: "by arXiv ID",
  pmid: "by PMID",
  pmcid: "by PMCID",
  corpus_id: "by corpus ID",
  title_match: "by title",
  search: "by title and author",
};

type Show = "all" | "found" | "check" | "missing" | "unchecked";
const SHOWS: { show: Show; label: string; title: string; has: (r: CheckedReference) => boolean }[] = [
  { show: "all", label: "All", title: "Every reference", has: () => true },
  { show: "found", label: "Found", title: "Found by identifier, or a likely match by title", has: (r) => r.status === "matched" || r.status === "likely" },
  { show: "check", label: "To check", title: "Something similar exists, but it differs from the reference", has: (r) => r.status === "possible" },
  { show: "missing", label: "Not found", title: "Nothing close enough in Semantic Scholar, or the look-up failed", has: (r) => r.status === "not_found" || r.status === "error" },
  { show: "unchecked", label: "Not checked yet", title: "Not reached before the check ran out of time", has: (r) => r.status === "unchecked" },
];

interface RowProps {
  item: CheckedReference;
  selected: boolean;
  onToggle: () => void;
  selectionFull: boolean;
}

function ReferenceRow({ item, selected, onToggle, selectionFull }: RowProps) {
  const status = STATUS[item.status];
  const paper = item.paper;
  // Only a reference that matched a paper has something to export
  return (
    <div class={`card${paper ? " card-selectable" : ""}${paper && selected ? " card-selected" : ""}`}>
      {paper && (
        <input
          type="checkbox"
          class="card-check"
          checked={selected}
          disabled={!selected && selectionFull}
          onChange={onToggle}
          aria-label={`Select for export: reference ${item.index}, ${paper.title}`}
        />
      )}
      <div class="metric-row">
        <span class="muted">{item.index}.</span>
        <span class={`badge ${status.cls}`}>{status.label}</span>
        {item.title_says_retracted && <span class="badge status-bad">Title says retracted</span>}
        {item.method && <span class="muted">{METHOD[item.method]}</span>}
        {item.title_similarity != null && (item.method === "title_match" || item.method === "search") && (
          <span class="muted" title="Share of the paper's title words that appear in the reference">
            title {Math.round(item.title_similarity * 100)}%
          </span>
        )}
      </div>
      <div class="card-meta reference-input">{item.input}</div>
      {paper && (
        <div class="reference-work">
          <div class="card-title">
            <a href={paper.url} target="_blank" rel="noopener noreferrer" title="This paper on semanticscholar.org">{paper.title}</a>
          </div>
          <div class="card-meta">
            {formatAuthors(paper)}
            {paper.year && <> &middot; {paper.year}</>}
            {paper.venue && <> &middot; {paper.venue}</>}
          </div>
          <div class="metric-row">
            <span class="badge badge-metric">
              <span class="metric-label">Citations</span>
              {formatNumber(paper.citation_count)}
            </span>
            {paper.pdf_url && (
              <a class="badge badge-green" href={paper.pdf_url} target="_blank" rel="noopener noreferrer" title="An open-access copy">Open PDF</a>
            )}
            {paper.full_text && (
              <a class="text-link" href={paper.full_text.url} target="_blank" rel="noopener noreferrer" title={`Full text through your library, via ${paper.full_text.via}`}>Full text</a>
            )}
            {paper.doi && (
              <a class="text-link" href={doiUrl(paper.doi)} target="_blank" rel="noopener noreferrer" title={paper.doi}>DOI {paper.doi}</a>
            )}
          </div>
        </div>
      )}
      {item.notes.map((note) => <div class="card-meta card-footnote" key={note}>{note}</div>)}
    </div>
  );
}

function References({ data, ctx }: { data: CheckReferencesOutput; ctx: ShellContext }) {
  const [results, setResults] = useState<CheckedReference[]>(data.results);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  const [show, setShow] = useState<Show>("all");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const s = summaryOf(results);
  const unchecked = results.filter((r) => r.status === "unchecked");
  const notFound = results.filter((r) => r.status === "not_found");
  const shown = results.filter(SHOWS.find((o) => o.show === show)!.has);
  const full = selected.size >= MAX_SELECTED;

  const checkRest = async () => {
    if (!ctx.callTool || working || unchecked.length === 0) return;
    setWorking(true);
    setError(null);
    const result = await ctx.callTool<CheckReferencesOutput>("check_references", { references: unchecked.map((r) => r.input) });
    if (result.data) setResults((now) => mergeChecked(now, result.data!.results));
    else setError(result.error ?? "The check failed.");
    setWorking(false);
  };

  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{s.total} reference{s.total === 1 ? "" : "s"} checked</h2>
        <p class="results-subtitle">Against Semantic Scholar · identifiers looked up directly, citations matched by title, author and year</p>
      </header>
      <section class="metrics-row">
        <MetricBadge label="Found" value={s.matched} />
        <MetricBadge label="Likely" value={s.likely} />
        <MetricBadge label="To check" value={s.possible} />
        <MetricBadge label="Not found" value={s.not_found} />
        {s.unchecked > 0 && <MetricBadge label="Not checked yet" value={s.unchecked} />}
        {s.errors > 0 && <MetricBadge label="Failed" value={s.errors} />}
      </section>
      {unchecked.length > 0 && (
        <div class="notice" role="status">
          {unchecked.length === 1 ? "One citation was" : `${unchecked.length} citations were`} not reached before the check ran out of time.{" "}
          {ctx.callTool ? (
            <button type="button" class="copy-button" onClick={checkRest} disabled={working}>
              {working ? "Checking…" : `Check the remaining ${unchecked.length}`}
            </button>
          ) : (
            "Ask for them to be checked again."
          )}
          {error && <span> {error}</span>}
        </div>
      )}
      <div class="sort-row" role="group" aria-label="Show">
        <span class="sort-label">Show</span>
        {SHOWS.map((o) => {
          const n = results.filter(o.has).length;
          // The last choice is only worth showing while something is waiting
          if (o.show === "unchecked" && n === 0 && show !== "unchecked") return null;
          return (
            <button
              key={o.show}
              type="button"
              class={`copy-button${show === o.show ? " is-active" : ""}`}
              aria-pressed={show === o.show}
              title={o.title}
              disabled={n === 0 && show !== o.show}
              onClick={() => setShow(o.show)}
            >
              {o.label} <span class="count">{n}</span>
            </button>
          );
        })}
      </div>
      {results.some((r) => r.paper) && (
        <SelectionBar
          pageIds={confidentPaperIds(results)}
          selected={selected}
          onChange={setSelected}
          ctx={ctx}
          selectLabel="Select found and likely"
          unselectLabel="Unselect found and likely"
        />
      )}
      {shown.map((r) => (
        <ReferenceRow
          key={r.index}
          item={r}
          selected={r.paper != null && selected.has(r.paper.id)}
          onToggle={() => r.paper && setSelected((sel) => toggleSelected(sel, r.paper!.id))}
          selectionFull={full}
        />
      ))}
      {shown.length === 0 && <p class="muted">No references of this kind.</p>}
      <p class="muted table-note">
        “Not found” means nothing close enough is in Semantic Scholar. It does not prove a reference is invented: some papers are
        missing, and books, reports and older works are less well covered. Semantic Scholar does not record retractions.{" "}
        {notFound.length > 0 && <CopyButton text={notFound.map((r) => r.input).join("\n")} label={`the ${notFound.length} not found`} />}
      </p>
    </div>
  );
}

render(
  <AppShell<CheckReferencesOutput> toolName="check_references">
    {(data, ctx) => <References data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
