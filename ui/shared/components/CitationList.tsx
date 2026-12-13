import { useState } from "preact/hooks";
import type { CitationOutput, CitationsOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { PaperCard } from "./PaperCard";
import { Pager } from "./Pager";
import { SelectionBar } from "./SelectionBar";
import { formatNumber } from "../utils/format";
import { MAX_SELECTED, toggleSelected } from "../utils/selection";

export type Show = "all" | "background" | "methodology" | "result" | "influential" | "with_context";

export const INTENT_LABEL: Record<string, string> = { background: "Background", methodology: "Methodology", result: "Result" };
export const INTENT_MEANS: Record<string, string> = {
  background: "Cited for context: earlier work, motivation or a definition",
  methodology: "Cited for a method, tool, dataset or approach that is used",
  result: "Cited to compare or extend findings",
};

/** Passages shown before "more" */
const CONTEXTS_SHOWN = 2;
/** The most one request can fetch */
export const MOST = 1000;

const keeps = (c: CitationOutput, show: Show): boolean =>
  show === "all" ? true : show === "influential" ? c.influential : show === "with_context" ? c.contexts.length > 0 : c.intents.includes(show);

function Contexts({ citation }: { citation: CitationOutput }) {
  const [all, setAll] = useState(false);
  const { contexts } = citation;
  if (contexts.length === 0) return null;
  const shown = all ? contexts : contexts.slice(0, CONTEXTS_SHOWN);
  return (
    <div class="contexts">
      {shown.map((c, i) => (
        <blockquote class="context" key={i}>
          {c.text}
          {c.intents.map((intent) => (
            <span class={`intent intent-${intent}`} key={intent}>{INTENT_LABEL[intent] ?? intent}</span>
          ))}
        </blockquote>
      ))}
      {contexts.length > CONTEXTS_SHOWN && (
        <button type="button" class="link-button" onClick={() => setAll(!all)}>
          {all ? "Show fewer passages" : `Show all ${contexts.length} passages`}
        </button>
      )}
    </div>
  );
}

interface CitationListProps {
  data: CitationsOutput;
  ctx: ShellContext;
  /** Fetches another page, or the same page with more on it. Undefined when the host does not let the view call tools. */
  onNavigate?: (changes: Record<string, unknown>) => void;
  busy: boolean;
  /** Which citations to show to begin with: "influential" when the list was opened from an influential-citations count */
  initialShow?: Show;
  /** True when the list sits inside another paper's card. Its own cards then do not open further lists. */
  nested?: boolean;
  /** Closes the list, when it was opened in place */
  onClose?: () => void;
}

/**
 * The papers that cite a paper, or that it cites, with what each citation is
 * for. The counts and the filter work on the citations fetched, so fetching
 * more makes them tell more.
 */
export function CitationList({ data, ctx, onNavigate, busy, initialShow = "all", nested, onClose }: CitationListProps) {
  const [show, setShow] = useState<Show>(initialShow);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  const { citations, paper, page, direction } = data;
  const citing = direction === "citations";

  const count = (s: Show): number => citations.filter((c) => keeps(c, s)).length;
  const options: { show: Show; label: string; title?: string }[] = [
    { show: "all", label: "All" },
    { show: "background", label: "Background", title: INTENT_MEANS.background },
    { show: "methodology", label: "Methodology", title: INTENT_MEANS.methodology },
    { show: "result", label: "Result", title: INTENT_MEANS.result },
    { show: "influential", label: "Influential", title: citing ? "This paper strongly shaped the citing one" : "The reference strongly shaped this paper" },
    { show: "with_context", label: "With citing text", title: "Semantic Scholar has the passage where the citation occurs" },
  ];
  const visible = citations.filter((c) => keeps(c, show));
  const total = citing ? paper.citation_count : paper.reference_count;
  const requestFilter = [data.filter.intent ? `intent ${data.filter.intent}` : null, data.filter.influential_only ? "influential only" : null].filter(Boolean).join(", ");
  const top = Math.max(data.counts.background, data.counts.methodology, data.counts.result, 1);
  const canFetchMore = onNavigate && page.next !== null && page.limit < MOST;
  const full = selected.size >= MAX_SELECTED;

  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{citing ? "Papers citing" : "References of"} “{paper.title}”{paper.year ? ` (${paper.year})` : ""}</h2>
        <p class="results-subtitle">
          {citing
            ? `Cited ${formatNumber(paper.citation_count)} times${paper.influential_citation_count != null ? ` · ${formatNumber(paper.influential_citation_count)} influential` : ""}`
            : `${formatNumber(paper.reference_count)} references`}
          {data.fetched > 0 && ` · ${formatNumber(data.fetched)} fetched here${citing ? ", newest first" : ""}`}
        </p>
      </header>

      {data.fetched === 0 ? (
        <div class="empty-state">
          <p>
            {page.offset > 0 ? "Nothing on this page."
              : citing ? "Semantic Scholar lists no citing papers."
              : data.withheld ? "The publisher of this paper withholds its reference list from Semantic Scholar, so it cannot be shown here. Look at the paper itself, or another index."
              : "Semantic Scholar lists no references for this paper."}
          </p>
        </div>
      ) : (
        <>
          <section class="chart-section">
            <h3>What the {citing ? "citations are" : "references are cited"} for</h3>
            <div class="chart-container hbar-chart">
              {(["background", "methodology", "result"] as const).map((intent) => (
                <div class="hbar-row" key={intent}>
                  <span class="hbar-label" title={INTENT_MEANS[intent]}>{INTENT_LABEL[intent]}</span>
                  <span class="hbar-track"><span class="hbar-fill" style={{ width: `${(data.counts[intent] / top) * 100}%` }} /></span>
                  <span class="hbar-value">{formatNumber(data.counts[intent])}</span>
                </div>
              ))}
            </div>
            <p class="muted table-note">
              Of the {formatNumber(data.fetched)} fetched: {formatNumber(data.counts.influential)} influential,{" "}
              {formatNumber(data.counts.with_context)} with citing text. One citation can have several purposes; one with no citing text has none.
              {canFetchMore && total != null && total > data.fetched && ` These are ${formatNumber(data.fetched)} of ${formatNumber(total)}.`}
            </p>
            {canFetchMore && (
              <div class="button-row">
                <button type="button" class="copy-button" disabled={busy} onClick={() => onNavigate({ limit: MOST, offset: 0 })}>
                  {busy ? "Fetching…" : `Fetch up to ${formatNumber(MOST)} to count and filter more`}
                </button>
              </div>
            )}
          </section>

          {requestFilter && (
            <div class="notice" role="status">
              This list was asked for with a filter ({requestFilter}): {formatNumber(citations.length)} of the {formatNumber(data.fetched)} fetched are shown.
            </div>
          )}

          <div class="sort-row" role="group" aria-label="Show">
            <span class="sort-label">Show</span>
            {options.map((o) => (
              <button
                key={o.show}
                type="button"
                class={`copy-button${show === o.show ? " is-active" : ""}`}
                aria-pressed={show === o.show}
                title={o.title}
                disabled={o.show !== "all" && count(o.show) === 0}
                onClick={() => setShow(o.show)}
              >
                {o.label} <span class="count">{formatNumber(count(o.show))}</span>
              </button>
            ))}
          </div>

          <SelectionBar
            pageIds={visible.map((c) => c.paper.id)}
            selected={selected}
            onChange={setSelected}
            ctx={ctx}
            selectLabel="Select shown"
            unselectLabel="Unselect shown"
          />
          <ol class="results-list numbered-list">
            {visible.map((c, i) => (
              <li key={c.paper.id || `${i}-${c.paper.title}`} class="numbered-item">
                <PaperCard
                  paper={c.paper}
                  ctx={nested ? undefined : ctx}
                  selected={selected.has(c.paper.id)}
                  onToggle={c.paper.id ? () => setSelected((s) => toggleSelected(s, c.paper.id)) : undefined}
                  selectionFull={full}
                  marks={
                    <>
                      {c.influential && <span class="badge badge-gold" title="Semantic Scholar judges this citation influential">Influential</span>}
                      {c.intents.map((intent) => (
                        <span class={`intent intent-${intent}`} key={intent} title={INTENT_MEANS[intent]}>{INTENT_LABEL[intent] ?? intent}</span>
                      ))}
                    </>
                  }
                >
                  <Contexts citation={c} />
                </PaperCard>
              </li>
            ))}
          </ol>
          {visible.length === 0 && (
            <p class="muted" role="status">
              {busy ? "Fetching more…" : `None of the ${formatNumber(data.fetched)} fetched is of this kind.${canFetchMore ? " Fetching more may find some." : ""}`}
            </p>
          )}
        </>
      )}
      <Pager page={page} onNavigate={onNavigate} busy={busy} />
      {onClose && (
        <div class="button-row">
          <button type="button" class="link-button" onClick={onClose}>Close this list</button>
        </div>
      )}
    </div>
  );
}
