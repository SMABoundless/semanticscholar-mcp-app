import { render } from "preact";
import { useState } from "preact/hooks";
import type { ClusterPapersOutput, PaperGroup } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { CopyButton } from "./shared/components/CopyButton";
import { GroupMap } from "./shared/components/GroupMap";
import { PaperCard } from "./shared/components/PaperCard";
import { PaperList } from "./shared/components/PaperList";
import { SelectionBar } from "./shared/components/SelectionBar";
import { formatAuthors, formatNumber } from "./shared/utils/format";
import { type GroupOrder, allPaperIds, orderPapers, yearSpan } from "./shared/utils/groups";
import { MAX_SELECTED, addSelected, allSelected, removeSelected, toggleSelected } from "./shared/utils/selection";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

/** Fewest and most groups the papers can be divided into; the server's limits */
const FEWEST = 2;
const MOST = 12;
/** Papers of a group listed before "Show more" */
const STEP = 20;
/** Typical papers shown for each group while all groups are on show */
const TYPICAL = 3;

/** A group is called by the words that set its titles apart; one with none is called by its number alone */
const groupName = (g: PaperGroup): string => (g.terms.length > 0 ? g.terms.slice(0, 3).join(" · ") : `Group ${g.number}`);
const shortTerm = (g: PaperGroup): string | null => (g.terms[0] ? (g.terms[0].length > 22 ? `${g.terms[0].slice(0, 21)}…` : g.terms[0]) : null);

function GroupFacts({ group, seeded }: { group: PaperGroup; seeded: boolean }) {
  const years = yearSpan(group);
  const facts = [
    `${formatNumber(group.size)} paper${group.size === 1 ? "" : "s"}`,
    years ? (group.year_median != null && group.year_from !== group.year_to ? `${years}, half since ${group.year_median}` : years) : null,
    group.fields.length > 0 ? group.fields.map((f) => f.name).join(", ") : null,
    seeded && group.seed_similarity != null ? `likeness to the compared paper ${group.seed_similarity.toFixed(2)}` : null,
  ].filter(Boolean);
  return <p class="results-subtitle">{facts.join(" · ")}</p>;
}

function Groups({ data, ctx }: { data: ClusterPapersOutput; ctx: ShellContext }) {
  const [shown, setShown] = useState<number | null>(null);
  const [peek, setPeek] = useState<number | null>(null);
  const [order, setOrder] = useState<GroupOrder>("typical");
  const [listed, setListed] = useState(STEP);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());

  const k = data.groups.length;
  const seeded = data.seed != null;
  const group = shown != null ? data.groups.find((g) => g.number === shown) ?? null : null;
  const show = (number: number | null) => {
    setShown(number);
    setListed(STEP);
  };
  const regroup = (groups: number) => ctx.navigate?.({ query: undefined, citations_of: undefined, references_of: undefined, detail_group: undefined, paper_ids: allPaperIds(data), label: data.source.label, groups });
  const full = selected.size >= MAX_SELECTED;
  const orders: { order: GroupOrder; label: string; title: string }[] = [
    { order: "typical", label: "Most typical", title: "Nearest the middle of the group first" },
    { order: "cited", label: "Most cited", title: "By citation count" },
    { order: "newest", label: "Newest", title: "By publication date" },
    ...(seeded ? [{ order: "seed" as const, label: "Most like the compared paper", title: "By likeness to the compared paper" }] : []),
  ];

  return (
    <>
      {data.seed && (
        <p class="group-seed">
          <span class="sort-label">Compared with</span>{" "}
          <a href={data.seed.url} target="_blank" rel="noopener noreferrer">{data.seed.title}</a>
          {data.seed.year ? ` (${data.seed.year})` : ""}, which falls nearest group {data.seed.nearest_group}
          {data.seed.in_set ? " and is one of the papers grouped" : ""}.
        </p>
      )}

      <div class="sort-row" role="group" aria-label="Group shown">
        <span class="sort-label">Show</span>
        <button type="button" class={`copy-button${shown == null ? " is-active" : ""}`} aria-pressed={shown == null} onClick={() => show(null)}>
          All groups
        </button>
        {data.groups.map((g) => (
          <button
            key={g.number}
            type="button"
            class={`copy-button${shown === g.number ? " is-active" : ""}`}
            aria-pressed={shown === g.number}
            title={`Group ${g.number}: ${groupName(g)}`}
            onClick={() => show(shown === g.number ? null : g.number)}
            onPointerEnter={() => setPeek(g.number)}
            onPointerLeave={() => setPeek(null)}
            onFocus={() => setPeek(g.number)}
            onBlur={() => setPeek(null)}
          >
            <span class="chip-number">{g.number}</span>
            {shortTerm(g) && <> {shortTerm(g)}</>} <span class="count">{formatNumber(g.size)}</span>
          </button>
        ))}
      </div>

      <section class="chart-container">
        <GroupMap data={data} shown={peek ?? shown} onPick={(n) => show(shown === n ? null : n)} />
        <p class="map-key">
          {(peek ?? shown) != null ? (
            <>
              <span class="key-dot is-picked" aria-hidden="true" /> group {peek ?? shown}
              <span class="key-dot" aria-hidden="true" /> the other papers
            </>
          ) : (
            <>
              <span class="key-dot" aria-hidden="true" /> a paper
            </>
          )}
          <span class="key-number" aria-hidden="true">1</span> the middle of a group
          {data.seed && (
            <>
              <span class="key-seed" aria-hidden="true" /> the compared paper
            </>
          )}
        </p>
        <p class="muted table-note">
          Dots that are close are usually alike, but the map keeps only about {Math.round(data.map_kept * 100)}% of how these papers differ,
          so two dots can touch and still be far apart. It looks from the side that sets the groups' middles furthest apart. Press a number or a dot to pick out a group.
        </p>
      </section>

      {ctx.navigate && (
        <div class="button-row">
          <span class="sort-label">{k} groups</span>
          <button type="button" class="copy-button" disabled={ctx.busy || k <= FEWEST} onClick={() => regroup(k - 1)}>Fewer groups</button>
          <button type="button" class="copy-button" disabled={ctx.busy || k >= MOST || k >= data.placed} onClick={() => regroup(k + 1)}>More groups</button>
          <span class="muted">{ctx.busy ? "Grouping again…" : data.groups_asked ? "The number was asked for." : "The number was chosen for these papers."}</span>
        </div>
      )}

      {group ? (
        <section class="group-open">
          <header class="results-header">
            <h3 class="group-title">
              <span class="group-number">{group.number}</span> {groupName(group)}
            </h3>
            <GroupFacts group={group} seeded={seeded} />
          </header>
          <div class="sort-row" role="group" aria-label="Order">
            <span class="sort-label">Order</span>
            {orders.map((o) => (
              <button key={o.order} type="button" class={`copy-button${order === o.order ? " is-active" : ""}`} aria-pressed={order === o.order} title={o.title} onClick={() => setOrder(o.order)}>
                {o.label}
              </button>
            ))}
          </div>
          <SelectionBar pageIds={group.papers.map((m) => m.paper.id)} selected={selected} onChange={setSelected} ctx={ctx} selectLabel="Select group" unselectLabel="Unselect group" />
          <ol class="results-list numbered-list">
            {orderPapers(group.papers, order).slice(0, listed).map((m) => (
              <li key={m.paper.id} class="numbered-item">
                <PaperCard
                  paper={m.paper}
                  ctx={ctx}
                  selected={selected.has(m.paper.id)}
                  onToggle={() => setSelected((s) => toggleSelected(s, m.paper.id))}
                  selectionFull={full}
                  marks={
                    seeded && m.seed_similarity != null ? (
                      <span class="badge" title="How alike this paper and the compared paper are: the cosine of their embeddings, 1 when identical">
                        Likeness {m.seed_similarity.toFixed(2)}
                      </span>
                    ) : undefined
                  }
                />
              </li>
            ))}
          </ol>
          <div class="button-row">
            {group.size > listed && (
              <button type="button" class="copy-button" onClick={() => setListed(listed + STEP)}>
                Show {Math.min(STEP, group.size - listed)} more of {formatNumber(group.size)}
              </button>
            )}
            <button type="button" class="link-button" onClick={() => show(null)}>Back to all groups</button>
          </div>
        </section>
      ) : (
        <>
          <SelectionBar pageIds={data.groups.flatMap((g) => g.papers.map((m) => m.paper.id))} selected={selected} onChange={setSelected} ctx={ctx} selectLabel="Select all" unselectLabel="Unselect all" />
          <ol class="group-list">
            {data.groups.map((g) => {
              const ids = g.papers.map((m) => m.paper.id);
              const ticked = allSelected(selected, ids);
              return (
                <li key={g.number} class={`card group-card${peek === g.number ? " is-peeked" : ""}`}>
                  <h3 class="group-title">
                    <span class="group-number">{g.number}</span> {groupName(g)}
                  </h3>
                  <GroupFacts group={g} seeded={seeded} />
                  <ul class="group-typical">
                    {g.papers.slice(0, TYPICAL).map((m) => (
                      <li key={m.paper.id}>
                        <a href={m.paper.url} target="_blank" rel="noopener noreferrer">{m.paper.title}</a>
                        <span class="muted">
                          {formatAuthors(m.paper, 2)}
                          {m.paper.year ? ` · ${m.paper.year}` : ""} · cited {formatNumber(m.paper.citation_count)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div class="card-actions">
                    <button type="button" class="copy-button" onClick={() => show(g.number)}>
                      {g.size > TYPICAL ? `Show all ${formatNumber(g.size)} papers` : "Show as cards"}
                    </button>
                    <button type="button" class="link-button" onClick={() => setSelected(ticked ? removeSelected(selected, ids) : addSelected(selected, ids))}>
                      {ticked ? "Unselect this group" : "Select this group"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
          <p class="muted table-note">Under each group are its most typical papers: those nearest its middle.</p>
        </>
      )}
    </>
  );
}

function View({ data, ctx }: { data: ClusterPapersOutput; ctx: ShellContext }) {
  const k = data.groups.length;
  const nothing = data.considered === 0;
  return (
    <div class="results-container">
      <header class="results-header">
        <h2>
          {nothing ? "No papers to group" : k > 1 ? `${formatNumber(data.placed)} papers in ${k} groups` : `${formatNumber(data.considered)} paper${data.considered === 1 ? "" : "s"}`}
        </h2>
        <p class="results-subtitle">{data.source.label}{k > 1 ? " · grouped by how alike their SPECTER2 embeddings are" : ""}</p>
      </header>

      {nothing && (
        <div class="empty-state">
          <p>{data.source.kind === "search" ? "The search found no papers."
            : data.source.kind === "ids" ? "None of the papers named is known to Semantic Scholar."
            : data.source.kind === "citations" ? "Semantic Scholar lists no papers citing that paper."
            : data.source.kind === "references" ? "Semantic Scholar lists no references for that paper."
            : "Run a search first, or name the papers to group."}</p>
        </div>
      )}
      {data.left_out > 0 && (
        <div class="notice" role="status">
          These are the first {formatNumber(data.considered)}; {formatNumber(data.left_out)} more {data.source.kind === "search" ? "match the search" : data.source.kind === "citations" ? "cite the paper (these are the newest)" : data.source.kind === "references" ? "are cited by it" : "were in the results"}. Ask for a higher limit (up to 500) to group more.
        </div>
      )}
      {data.not_found.length > 0 && (
        <div class="notice" role="status">
          Semantic Scholar does not know {data.not_found.length === 1 ? "this ID" : `these ${data.not_found.length} IDs`}: <code>{data.not_found.join(", ")}</code>{" "}
          <CopyButton text={data.not_found.join("\n")} />
        </div>
      )}
      {data.seed_problem && <div class="notice" role="status">{data.seed_problem}</div>}
      {!nothing && k <= 1 && (
        <div class="notice" role="status">
          {data.placed === 0
            ? "Semantic Scholar has no embedding for any of these papers, so they cannot be grouped."
            : `Too few papers to divide into groups: at least 8 with an embedding are needed, and ${data.placed === 1 ? "there is 1" : `there are ${data.placed}`}.`}
        </div>
      )}

      {k > 1 && <Groups key={`${k}:${data.placed}:${data.groups.map((g) => g.size).join(",")}`} data={data} ctx={ctx} />}
      {k === 1 && <PaperList papers={data.groups[0].papers.map((m) => m.paper)} ctx={ctx} whole emptyMessage="" />}

      {data.without_embedding.length > 0 && (
        <details class="expandable group-unplaced">
          <summary>
            {formatNumber(data.without_embedding.length)} paper{data.without_embedding.length === 1 ? "" : "s"} not placed: Semantic Scholar has no embedding for {data.without_embedding.length === 1 ? "it" : "them"}
          </summary>
          <ol class="results-list">
            {data.without_embedding.map((paper) => (
              <li key={paper.id}>
                <PaperCard paper={paper} ctx={ctx} />
              </li>
            ))}
          </ol>
        </details>
      )}

      {k > 1 && (
        <p class="muted card-footnote">
          The vectors are Semantic Scholar's: SPECTER2 makes one from each paper's title and abstract. The groups are worked out by this app from those vectors (Ward's method) and are not Semantic Scholar's.
          Groups shade into each other, so a paper near the edge of one could as well sit in the next. The words beside a group are those that set its titles apart from the other groups'; they are a hint, not a name.
        </p>
      )}
    </div>
  );
}

render(
  <AppShell<ClusterPapersOutput> toolName="cluster_papers">{(data, ctx) => <View data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
