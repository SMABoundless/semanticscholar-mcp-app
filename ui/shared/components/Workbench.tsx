import { useState } from "preact/hooks";
import type { PaperOutput, RecommendationsOutput, SeedPaper } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { PaperCard } from "./PaperCard";
import { SelectionBar } from "./SelectionBar";
import { ToggleRow } from "./FilterLine";
import { formatNumber } from "../utils/format";
import { MAX_SELECTED, toggleSelected } from "../utils/selection";

/** The most papers either list can hold */
const MAX_SEEDS = 100;

const seedOf = (p: PaperOutput): SeedPaper => ({ id: p.id, title: p.title, year: p.year });
const without = (seeds: SeedPaper[], id: string): SeedPaper[] => seeds.filter((s) => s.id !== id);

function SeedList({ title, hint, seeds, onRemove }: { title: string; hint: string; seeds: SeedPaper[]; onRemove?: (id: string) => void }) {
  return (
    <div class="seed-list">
      <h3>{title} <span class="count">{seeds.length}</span></h3>
      {seeds.length === 0 ? (
        <p class="muted">{hint}</p>
      ) : (
        <ul class="plain-list">
          {seeds.map((s) => (
            <li class="id-row" key={s.id}>
              <span>{s.title ?? <code>{s.id}</code>}{s.title && s.year ? ` (${s.year})` : ""}</span>
              {onRemove && (
                <button type="button" class="copy-button" onClick={() => onRemove(s.id)} aria-label={`Remove from the list: ${s.title ?? s.id}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface WorkbenchProps {
  data: RecommendationsOutput;
  ctx: ShellContext;
  /** For recommendations from one paper: re-runs them from the other pool */
  onNavigate?: (changes: Record<string, unknown>) => void;
}

/**
 * Recommendations that can be steered. Each recommended paper can be put on
 * the "more like these" or the "less like these" list; asking again sends both
 * lists to Semantic Scholar and replaces the recommendations with its answer.
 */
export function Workbench({ data, ctx, onNavigate }: WorkbenchProps) {
  const [current, setCurrent] = useState(data);
  const [positive, setPositive] = useState<SeedPaper[]>(data.positive);
  const [negative, setNegative] = useState<SeedPaper[]>(data.negative);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  // The view was handed new data (the pool was changed): start again from it
  const [seenData, setSeenData] = useState(data);
  if (data !== seenData) {
    setSeenData(data);
    setCurrent(data);
    setPositive(data.positive);
    setNegative(data.negative);
  }

  const callTool = ctx.callTool;
  const same = (a: SeedPaper[], b: SeedPaper[]) => a.length === b.length && a.every((s, i) => s.id === b[i].id);
  const changed = !same(positive, current.positive) || !same(negative, current.negative);
  const onList = (id: string): "positive" | "negative" | null =>
    positive.some((s) => s.id === id) ? "positive" : negative.some((s) => s.id === id) ? "negative" : null;

  const more = (p: PaperOutput) => {
    setNegative((n) => without(n, p.id));
    setPositive((list) => (list.some((s) => s.id === p.id) ? without(list, p.id) : list.length < MAX_SEEDS ? [...list, seedOf(p)] : list));
  };
  const less = (p: PaperOutput) => {
    setPositive((list) => without(list, p.id));
    setNegative((list) => (list.some((s) => s.id === p.id) ? without(list, p.id) : list.length < MAX_SEEDS ? [...list, seedOf(p)] : list));
  };

  const refine = async () => {
    if (!callTool || working || positive.length === 0) return;
    setWorking(true);
    setFailure(null);
    const result = await callTool<RecommendationsOutput>("recommendations_from_lists", {
      positive_paper_ids: positive.map((s) => s.id),
      negative_paper_ids: negative.map((s) => s.id),
      limit: Math.max(current.papers.length, 20),
    });
    if (result.data) {
      // The titles already on show are kept where the reply has none
      const titled = (seeds: SeedPaper[], known: SeedPaper[]) => seeds.map((s, i) => (s.title ? s : { ...s, title: known[i]?.title ?? null, year: known[i]?.year ?? null }));
      const next = { ...result.data, positive: titled(result.data.positive, positive), negative: titled(result.data.negative, negative) };
      setCurrent(next);
      setPositive(next.positive);
      setNegative(next.negative);
      window.scrollTo({ top: 0 });
    } else {
      setFailure(result.error ?? "The request failed.");
    }
    setWorking(false);
  };

  const { papers } = current;
  const full = selected.size >= MAX_SELECTED;
  const steering = Boolean(callTool);
  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{formatNumber(papers.length)} recommendation{papers.length === 1 ? "" : "s"}</h2>
        <p class="results-subtitle">
          {current.mode === "paper"
            ? `Similar to one paper · from ${current.pool === "all-cs" ? "all computer science papers" : "recent papers (about the last two months)"}`
            : "Steered by the two lists below · from recent papers (about the last two months)"}
        </p>
      </header>

      {current.mode === "paper" && onNavigate && (
        <ToggleRow
          label="From"
          busy={ctx.busy || working}
          onNavigate={onNavigate}
          options={[
            { label: "Recent papers", active: current.pool !== "all-cs", changes: { from: "recent" }, title: "Papers of about the last two months, in any field" },
            { label: "All computer science", active: current.pool === "all-cs", changes: { from: "all-cs" }, title: "Computer science papers of any date" },
          ]}
        />
      )}

      <section class="seed-lists">
        <SeedList title="More like these" hint="Nothing here yet." seeds={positive} onRemove={steering && positive.length > 1 ? (id) => setPositive((l) => without(l, id)) : undefined} />
        <SeedList
          title="Less like these"
          hint={steering ? "Press “Less like this” on a paper that is off target." : "None."}
          seeds={negative}
          onRemove={steering ? (id) => setNegative((l) => without(l, id)) : undefined}
        />
      </section>
      {steering ? (
        <div class="button-row">
          <button type="button" class="primary-button" disabled={!changed || working || positive.length === 0} onClick={refine}>
            {working ? "Asking…" : "Recommend again from these lists"}
          </button>
          <span class="muted">
            {changed ? "The lists have changed since these recommendations were made." : "Press “More like this” or “Less like this” on the papers below, then ask again."}
          </span>
        </div>
      ) : (
        <p class="muted table-note">This host does not let the view ask again. Name the papers to move towards and away from, and ask for new recommendations.</p>
      )}
      {failure && <div class="notice" role="alert">The recommendations could not be fetched: {failure}</div>}

      {papers.length === 0 ? (
        <div class="empty-state">
          <p>Nothing {current.mode === "paper" && current.pool === "all-cs" ? "in computer science" : "recent"} is close to {positive.length === 1 ? "this paper" : "these papers"}.</p>
        </div>
      ) : (
        <>
          <SelectionBar pageIds={papers.map((p) => p.id)} selected={selected} onChange={setSelected} ctx={ctx} selectLabel="Select all" unselectLabel="Unselect all" />
          <ol class="results-list numbered-list">
            {papers.map((paper) => {
              const list = onList(paper.id);
              return (
                <li key={paper.id} class="numbered-item">
                  <PaperCard
                    paper={paper}
                    ctx={ctx}
                    selected={selected.has(paper.id)}
                    onToggle={() => setSelected((s) => toggleSelected(s, paper.id))}
                    selectionFull={full}
                    actions={steering && (
                      <>
                        <button type="button" class={`copy-button${list === "positive" ? " is-active" : ""}`} aria-pressed={list === "positive"} onClick={() => more(paper)}>
                          More like this
                        </button>
                        <button type="button" class={`copy-button${list === "negative" ? " is-active" : ""}`} aria-pressed={list === "negative"} onClick={() => less(paper)}>
                          Less like this
                        </button>
                      </>
                    )}
                  />
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}
