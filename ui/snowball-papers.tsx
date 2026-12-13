import { render } from "preact";
import { useState } from "preact/hooks";
import type { SnowballCandidate, SnowballLink, SnowballOutput, SnowballSeed } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { INTENT_LABEL, INTENT_MEANS } from "./shared/components/CitationList";
import { ToggleRow } from "./shared/components/FilterLine";
import { PaperCard } from "./shared/components/PaperCard";
import { SelectionBar } from "./shared/components/SelectionBar";
import { formatNumber } from "./shared/utils/format";
import { MAX_SELECTED, toggleSelected } from "./shared/utils/selection";
import { MAX_SEEDS, type SnowballOrder, directionWords, linkedToAtLeast, minSeedChoices, nextLimit, orderCandidates, seedNumbers, withTicked } from "./shared/utils/snowball";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

/** Candidates listed before "Show more" */
const STEP = 20;

const plural = (n: number, one: string, many = `${one}s`): string => `${formatNumber(n)} ${n === 1 ? one : many}`;

function seedFacts(seed: SnowballSeed): string {
  if (seed.state === "waiting") return "Not read yet";
  if (seed.state === "failed") return `Could not be read: ${seed.problem ?? "the request failed"}`;
  return [
    seed.references_read == null ? null
      : seed.references_withheld ? `references withheld by the publisher${seed.reference_count ? ` (${formatNumber(seed.reference_count)})` : ""}`
      : seed.references_read === 0 && seed.references_unmatched === 0 ? "no references listed by Semantic Scholar"
      : `${plural(seed.references_read, "reference")} read${seed.references_unmatched > 0 ? `, ${formatNumber(seed.references_unmatched)} more not matched to a paper` : ""}`,
    seed.citations_read == null ? null
      : seed.citations_cut ? `the newest ${formatNumber(seed.citations_read)} of ${formatNumber(seed.citation_count)} citing papers read`
      : `${plural(seed.citations_read, "citing paper")} read`,
    seed.linked_seeds > 0 ? `linked to ${plural(seed.linked_seeds, "other seed")}` : null,
  ].filter(Boolean).join(" · ").replace(/^./, (first) => first.toUpperCase());
}

/** One row of a card: the seeds a paper is cited by, or the seeds it cites, each with what the citation is for. */
function LinkRow({ label, links, seeds }: { label: string; links: SnowballLink[]; seeds: SnowballSeed[] }) {
  if (links.length === 0) return null;
  return (
    <div class="link-row">
      <span class="sort-label">{label}</span>
      {links.map((link) => {
        const seed = seeds[link.seed - 1];
        return (
          <span class="link-seed" key={link.seed}>
            <span class="seed-chip" title={seed ? `${seed.title}${seed.year ? ` (${seed.year})` : ""}` : undefined}>Seed {link.seed}</span>
            {link.influential && <span class="badge badge-gold" title="Semantic Scholar judges this citation influential: the cited paper strongly shaped the citing one">Influential</span>}
            {link.intents.map((intent) => (
              <span class={`intent intent-${intent}`} key={intent} title={INTENT_MEANS[intent]}>{INTENT_LABEL[intent] ?? intent}</span>
            ))}
          </span>
        );
      })}
    </div>
  );
}

function Snowball({ data, ctx }: { data: SnowballOutput; ctx: ShellContext }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  const [order, setOrder] = useState<SnowballOrder>("connected");
  const [listed, setListed] = useState(STEP);

  const seeds = data.seeds;
  const n = seeds.length;
  if (n === 0) {
    return (
      <div class="empty-state">
        <p>
          {data.not_found.length > 0
            ? `None of the seed papers named is known to Semantic Scholar: ${data.not_found.join(", ")}`
            : "There are no papers to start from. Ask for a search first, or name the seed papers."}
        </p>
      </div>
    );
  }

  const read = seeds.filter((s) => s.state === "read").length;
  const failed = seeds.filter((s) => s.state === "failed");
  const withheld = seeds.filter((s) => s.references_withheld);
  const cut = seeds.filter((s) => s.citations_cut);
  const seedIds = seeds.map((s) => s.id);
  // The seeds are always named when asking again: the server's "most recent list" is by now the candidates
  const again = (changes: Record<string, unknown> = {}) => ctx.navigate?.({ seed_ids: seedIds, ...changes });
  const candidates = orderCandidates(data.candidates, order);
  const shown = candidates.slice(0, listed);
  const full = selected.size >= MAX_SELECTED;
  const more = nextLimit(data);
  const next = withTicked(data, selected);
  const anyCandidates = data.by_seeds.length > 0;
  const kept = [
    data.filter.year ? `published ${data.filter.year}` : null,
    data.filter.intent ? `links for ${data.filter.intent} only` : null,
    data.filter.influential_only ? "influential links only" : null,
  ].filter(Boolean);

  const addToSeeds = () => {
    if (next.added === 0) return;
    setSelected(new Set());
    setListed(STEP);
    ctx.navigate?.({ seed_ids: next.ids });
  };

  return (
    <div class="results-container">
      <header class="results-header">
        <h2>
          {plural(data.candidates_total, "candidate paper")} from {plural(n, "seed")}
          {data.filter.min_seeds > 1 && `, linked to at least ${data.filter.min_seeds}`}
        </h2>
        <p class="results-subtitle">
          {[`Snowballing: ${directionWords(data.direction)}, repeats and the seeds themselves left out`, ...kept].join(" · ")}
        </p>
      </header>

      {data.waiting > 0 && (
        <div class="notice" role="status">
          {read} of the {n} seeds have been read so far, because one request may only take so long. The papers below come from those {read}.{" "}
          {ctx.navigate ? (
            <button type="button" class="copy-button" onClick={() => again()} disabled={ctx.busy}>
              {ctx.busy ? "Reading…" : `Carry on with the remaining ${data.waiting}`}
            </button>
          ) : (
            "Ask for the snowballing to be carried on."
          )}
        </div>
      )}
      {failed.length > 0 && (
        <div class="notice" role="alert">
          {seedNumbers(failed.map((s) => s.number)).replace(/^s/, "S")} could not be read.{" "}
          {ctx.navigate && data.waiting === 0 && (
            <button type="button" class="copy-button" onClick={() => again()} disabled={ctx.busy}>{ctx.busy ? "Reading…" : "Try again"}</button>
          )}
        </div>
      )}
      {withheld.length > 0 && (
        <div class="notice" role="status">
          The publisher{withheld.length === 1 ? "" : "s"} of {seedNumbers(withheld.map((s) => s.number))} withhold{withheld.length === 1 ? "s its reference list" : " their reference lists"} from
          Semantic Scholar, so the papers {withheld.length === 1 ? "it cites" : "they cite"} are not among the candidates. Check{" "}
          {withheld.length === 1 ? "that reference list" : "those reference lists"} by hand, or in another index.
        </div>
      )}
      {data.not_found.length > 0 && (
        <div class="notice" role="status">Not known to Semantic Scholar, so not among the seeds: {data.not_found.join(", ")}</div>
      )}

      <details class="expandable seed-details" open={n <= 8}>
        <summary>The {plural(n, "seed")}{data.seeds_from === "last_results" ? ": the most recent list of papers" : ""}</summary>
        <ol class="plain-list seed-rows">
          {seeds.map((seed) => (
            <li key={seed.id}>
              <span class="seed-chip">Seed {seed.number}</span>{" "}
              <a href={seed.url} target="_blank" rel="noopener noreferrer" title="This paper on semanticscholar.org">{seed.title}</a>
              {seed.year ? ` (${seed.year})` : ""}
              <span class="muted seed-facts">{seedFacts(seed)}</span>
            </li>
          ))}
        </ol>
        {cut.length > 0 && (
          <p class="muted">
            Semantic Scholar lists a paper's citing papers newest first, and {formatNumber(data.citations_per_seed)} were read for each seed.{" "}
            {ctx.navigate && data.citations_per_seed < 5000 && (
              <button type="button" class="copy-button" onClick={() => again({ citations_per_seed: Math.min(5000, data.citations_per_seed * 2) })} disabled={ctx.busy}>
                Read {formatNumber(Math.min(5000, data.citations_per_seed * 2))} for each
              </button>
            )}
          </p>
        )}
      </details>

      {/* Where the view may not ask again, the buttons below are missing, and this line says what they would */}
      {!ctx.navigate && anyCandidates && (
        <p class="muted">{data.by_seeds.map((b) => `Linked to ${plural(b.seeds, "seed")}: ${formatNumber(b.papers)}`).join(" · ")}</p>
      )}

      {ctx.navigate && (
        <>
          <ToggleRow
            label="Take"
            busy={ctx.busy}
            onNavigate={again}
            options={[
              { label: "Both ways", active: data.direction === "both", changes: { direction: "both" }, title: "The papers the seeds cite, and the papers that cite the seeds" },
              { label: "Cited by the seeds", active: data.direction === "backward", changes: { direction: "backward" }, title: "Backward: only the papers in the seeds' reference lists" },
              { label: "Citing the seeds", active: data.direction === "forward", changes: { direction: "forward" }, title: "Forward: only the papers that cite the seeds" },
            ]}
          />
          {n > 1 && anyCandidates && (
            <div class="sort-row" role="group" aria-label="Linked to at least">
              <span class="sort-label">Linked to at least</span>
              {minSeedChoices(data).map((k) => (
                <button
                  key={k}
                  type="button"
                  class={`copy-button${data.filter.min_seeds === k ? " is-active" : ""}`}
                  aria-pressed={data.filter.min_seeds === k}
                  disabled={ctx.busy}
                  onClick={() => again({ min_seeds: k })}
                >
                  {plural(k, "seed")} <span class="count" title={`${formatNumber(linkedToAtLeast(data, k))} candidates are linked to at least ${k}`}>{formatNumber(linkedToAtLeast(data, k))}</span>
                </button>
              ))}
            </div>
          )}
          <ToggleRow
            label="Count"
            busy={ctx.busy}
            onNavigate={again}
            options={[
              { label: "Every link", active: !data.filter.influential_only, changes: { influential_only: false } },
              { label: "Influential links only", active: data.filter.influential_only, changes: { influential_only: true }, title: "Only citations Semantic Scholar judges influential: the cited paper strongly shaped the citing one" },
            ]}
          />
        </>
      )}

      {data.candidates.length === 0 ? (
        <div class="empty-state">
          <p>
            {read === 0 ? "No seed has been read yet, so there are no candidates."
              : anyCandidates ? `No paper is linked to ${data.filter.min_seeds} seeds or more.`
              : kept.length > 0 ? "No paper linked to the seeds passes these filters."
              : "Semantic Scholar lists no references or citing papers for the seeds read."}
          </p>
        </div>
      ) : (
        <>
          <div class="sort-row" role="group" aria-label="Order">
            <span class="sort-label">Order</span>
            {([
              { order: "connected", label: "Most connected", title: "Linked to the most seeds first; then the most influential links; then the most cited" },
              { order: "cited", label: "Most cited", title: "By citation count" },
              { order: "newest", label: "Newest", title: "By publication date" },
            ] as { order: SnowballOrder; label: string; title: string }[]).map((o) => (
              <button
                key={o.order}
                type="button"
                class={`copy-button${order === o.order ? " is-active" : ""}`}
                aria-pressed={order === o.order}
                title={o.title}
                onClick={() => { setOrder(o.order); setListed(STEP); }}
              >
                {o.label}
              </button>
            ))}
          </div>
          <SelectionBar
            pageIds={shown.map((c) => c.paper.id)}
            selected={selected}
            onChange={setSelected}
            ctx={ctx}
            selectLabel="Select those shown"
            unselectLabel="Unselect those shown"
            extra={ctx.navigate && selected.size > 0 && (
              <button
                type="button"
                class="copy-button"
                disabled={ctx.busy || next.added === 0}
                title={next.added === 0 ? `A snowballing takes ${MAX_SEEDS} seeds at most` : "Run again with the ticked papers among the seeds: what was read is kept, and only the new seeds are read"}
                onClick={addToSeeds}
              >
                Add {next.left > 0 ? `${next.added} of the ticked` : "the ticked"} to the seeds
              </button>
            )}
          />
          <ol class="results-list numbered-list">
            {shown.map((c: SnowballCandidate) => (
              <li key={c.paper.id} class="numbered-item">
                <PaperCard
                  paper={c.paper}
                  ctx={ctx}
                  selected={selected.has(c.paper.id)}
                  onToggle={() => setSelected((s) => toggleSelected(s, c.paper.id))}
                  selectionFull={full}
                  marks={
                    <span class="badge badge-hybrid" title="How many of the seeds this paper is linked to">
                      {c.seeds === n && n > 1 ? `All ${n} seeds` : `${c.seeds} of ${plural(n, "seed")}`}
                    </span>
                  }
                >
                  <div class="link-rows">
                    <LinkRow label="Cited by" links={c.links.filter((l) => l.kind === "cited_by_seed")} seeds={seeds} />
                    <LinkRow label="Cites" links={c.links.filter((l) => l.kind === "cites_seed")} seeds={seeds} />
                  </div>
                </PaperCard>
              </li>
            ))}
          </ol>
          <div class="button-row">
            {listed < candidates.length && (
              <button type="button" class="copy-button" onClick={() => setListed(listed + STEP)}>
                Show {Math.min(STEP, candidates.length - listed)} more
              </button>
            )}
            <span class="muted">
              {formatNumber(shown.length)} of {formatNumber(data.candidates.length)} shown
              {data.candidates_total > data.candidates.length && `; these are the ${formatNumber(data.candidates.length)} most connected of ${formatNumber(data.candidates_total)}`}
            </span>
            {more != null && ctx.navigate && (
              <button type="button" class="copy-button" onClick={() => again({ limit: more })} disabled={ctx.busy}>
                Fetch the {formatNumber(more)} most connected
              </button>
            )}
          </div>
        </>
      )}

      <p class="muted table-note">
        A paper linked to more seeds comes first; among equals, the one with more influential links, then the more cited.
        {n === 1 && " With one seed every paper is linked once, so several seeds are what make the order tell."} This is one step out from
        the seeds: tick the papers that belong and add them to the seeds to go a step further. A reference Semantic Scholar could not
        match to a paper cannot be a candidate, and the newest citing papers often have no purpose recorded yet.
      </p>
    </div>
  );
}

render(
  <AppShell<SnowballOutput> toolName="snowball_papers">
    {(data, ctx) => <Snowball data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
