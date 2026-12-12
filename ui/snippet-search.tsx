import { render } from "preact";
import { useState } from "preact/hooks";
import type { SnippetGroup, SnippetOutput, SnippetSearchOutput } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { FilterLine } from "./shared/components/FilterLine";
import { SelectionBar } from "./shared/components/SelectionBar";
import { formatNumber, markTerms, queryTerms } from "./shared/utils/format";
import { MAX_SELECTED, toggleSelected } from "./shared/utils/selection";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

/** Characters of a passage shown before "Show the whole passage" */
const SHOWN = 520;
const KIND: Record<string, string> = { body: "Body", abstract: "Abstract", title: "Title" };

/** A cut that ends at a word, not inside one. */
function cut(text: string): string {
  const head = text.slice(0, SHOWN);
  return `${head.slice(0, Math.max(head.lastIndexOf(" "), SHOWN - 40)).trimEnd()}…`;
}

function Passage({ snippet, terms }: { snippet: SnippetOutput; terms: string[] }) {
  const [whole, setWhole] = useState(false);
  const long = snippet.text.length > SHOWN + 80;
  const text = long && !whole ? cut(snippet.text) : snippet.text;
  return (
    <div class="passage">
      <div class="passage-head">
        {snippet.kind && <span class="type-badge">{KIND[snippet.kind] ?? snippet.kind}</span>}
        {snippet.section && <span class="passage-section">{snippet.section}</span>}
        {snippet.score != null && <span class="muted" title="How well the passage matches the query, from 0 to 1">match {snippet.score.toFixed(2)}</span>}
      </div>
      <p class="passage-text">
        {markTerms(text, terms).map((run, i) => (run.hit ? <mark key={i}>{run.text}</mark> : run.text))}
      </p>
      {long && (
        <button type="button" class="link-button" onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : "Show the whole passage"}
        </button>
      )}
    </div>
  );
}

function Group({ group, terms, selected, onToggle, full }: { group: SnippetGroup; terms: string[]; selected: boolean; onToggle: () => void; full: boolean }) {
  return (
    <div class={`card card-selectable${selected ? " card-selected" : ""}`}>
      <input type="checkbox" class="card-check" checked={selected} disabled={!selected && full} onChange={onToggle} aria-label={`Select: ${group.title}`} />
      <div class="card-title">
        <a href={group.url} target="_blank" rel="noopener noreferrer" title="This paper on semanticscholar.org">{group.title}</a>
      </div>
      <div class="card-meta">
        {group.authors.length > 0 ? `${group.authors.slice(0, 3).join(", ")}${group.authors.length > 3 ? ", et al." : ""}` : "No author listed"}
        {" "}&middot; <code>{group.id}</code>
        {group.license && <> &middot; {group.license}</>}
      </div>
      {group.snippets.map((s, i) => <Passage snippet={s} terms={terms} key={i} />)}
    </div>
  );
}

function SnippetView({ data, ctx }: { data: SnippetSearchOutput; ctx: ShellContext }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  const terms = queryTerms(data.query);
  if (data.count === 0) {
    return (
      <div class="empty-state">
        <p>No passages found for “{data.query}”.</p>
        <p class="muted">The body of a paper is searched only when Semantic Scholar holds its full text, which is mostly open-access papers.</p>
      </div>
    );
  }
  const full = selected.size >= MAX_SELECTED;
  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{formatNumber(data.count)} passage{data.count === 1 ? "" : "s"} from {formatNumber(data.groups.length)} paper{data.groups.length === 1 ? "" : "s"}</h2>
        <FilterLine filters={data.filters} extra={["Best match first", "the query's words are marked"]} />
        <code class="query-echo">{data.query}</code>
      </header>
      <SelectionBar pageIds={data.groups.map((g) => g.id)} selected={selected} onChange={setSelected} ctx={ctx} selectLabel="Select all papers" unselectLabel="Unselect all" />
      <ol class="results-list numbered-list">
        {data.groups.map((g) => (
          <li class="numbered-item" key={g.id}>
            <Group group={g} terms={terms} selected={selected.has(g.id)} onToggle={() => setSelected((s) => toggleSelected(s, g.id))} full={full} />
          </li>
        ))}
      </ol>
      <p class="muted table-note">
        Passages come from titles, abstracts and the body of papers whose full text Semantic Scholar holds. Figure captions and reference lists are not searched.
      </p>
    </div>
  );
}

render(
  <AppShell<SnippetSearchOutput> toolName="snippet_search">{(data, ctx) => <SnippetView data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
