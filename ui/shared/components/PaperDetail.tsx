import { useState } from "preact/hooks";
import type { CitationsOutput, ExportOutput, PaperDetailOutput, RecommendationsOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CitationList, MOST } from "./CitationList";
import { CopyButton } from "./CopyButton";
import { MetricBadge } from "./MetricBadge";
import { Workbench } from "./Workbench";
import { doiUrl, formatNumber, typeLabel } from "../utils/format";
import { useLoader } from "../utils/loader";

const FORMATS = [
  { format: "ris", label: "RIS" },
  { format: "bibtex", label: "BibTeX" },
  { format: "csv", label: "CSV" },
] as const;

/** Buttons that save this one paper as a citation file. */
function ExportButtons({ id, ctx }: { id: string; ctx: ShellContext }) {
  const [state, setState] = useState<{ working: string | null; note: string | null; file: ExportOutput | null }>({ working: null, note: null, file: null });
  const callTool = ctx.callTool;
  if (!callTool) return null;
  const save = async (format: string, label: string) => {
    setState({ working: label, note: null, file: null });
    const result = await callTool<ExportOutput>("export_papers", { format, paper_ids: [id], include_file: false });
    if (!result.data || result.data.records === 0) {
      setState({ working: null, note: `The export failed: ${result.error ?? "it came back empty."}`, file: null });
      return;
    }
    const file = result.data;
    const saved = await ctx.download({ filename: file.filename, mimeType: file.mime_type, text: file.content });
    setState({ working: null, note: saved ? `Saved as ${file.filename}.` : `The ${label} file could not be saved from here. Copy its text instead.`, file: saved ? null : file });
  };
  return (
    <>
      <div class="button-row">
        {FORMATS.map(({ format, label }) => (
          <button key={format} type="button" class="export-button" disabled={state.working !== null} onClick={() => save(format, label)}>
            {state.working === label ? "Exporting…" : `Export ${label}`}
          </button>
        ))}
      </div>
      {state.note && (
        <p class="muted" role="status">
          {state.note} {state.file && <CopyButton text={state.file.content} label="file text" />}
        </p>
      )}
    </>
  );
}

type Panel = "citations" | "influential" | "references" | "similar";

/**
 * The paper's counts, which are also the way in to what surrounds it: who
 * cites it and why, which of those it shaped, what it cites, and papers like
 * it. Each opens in place under the row, fetched only when asked for.
 */
function Around({ paper, ctx }: { paper: PaperDetailOutput; ctx: ShellContext }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const citations = useLoader<CitationsOutput>(ctx, "paper_citations");
  const references = useLoader<CitationsOutput>(ctx, "paper_references");
  const similar = useLoader<RecommendationsOutput>(ctx, "recommendations_for_paper");
  const can = Boolean(ctx.callTool);
  const busy = citations.loading || references.loading || similar.loading;

  const open = (which: Panel) => {
    if (panel === which) {
      setPanel(null);
      return;
    }
    setPanel(which);
    if (which === "citations" || which === "influential") {
      // Influential citations are picked out of those fetched, so fetch as many as one request allows
      const want = which === "influential" ? MOST : 50;
      const have = citations.data;
      if (!have || (have.page.limit < want && have.page.next !== null)) void citations.load({ paper_id: paper.id, limit: want, offset: 0 });
    } else if (which === "references") {
      if (!references.data) void references.load({ paper_id: paper.id, limit: 100 });
    } else if (!similar.data) {
      void similar.load({ paper_id: paper.id });
    }
  };
  const press = (which: Panel, has: boolean) => (can && has ? () => open(which) : undefined);
  const current = panel === "references" ? references : panel === "similar" ? similar : panel ? citations : null;
  const close = () => setPanel(null);

  return (
    <>
      <section class="metrics-row">
        <MetricBadge label="Citations" value={paper.citation_count} onClick={press("citations", paper.citation_count > 0)} open={panel === "citations"} disabled={busy && panel !== "citations"} title="Show the papers that cite this one, and what for" />
        {paper.influential_citation_count != null && (
          <MetricBadge label="Influential citations" value={paper.influential_citation_count} onClick={press("influential", paper.influential_citation_count > 0)} open={panel === "influential"} disabled={busy && panel !== "influential"} title="Show the citing papers this one strongly shaped" />
        )}
        {paper.reference_count != null && (
          <MetricBadge label="References" value={paper.reference_count} onClick={press("references", paper.reference_count > 0)} open={panel === "references"} disabled={busy && panel !== "references"} title="Show the papers this one cites, and what for" />
        )}
        {can && <MetricBadge label="Similar papers" onClick={() => open("similar")} open={panel === "similar"} disabled={busy && panel !== "similar"} title="Show papers Semantic Scholar recommends from this one" />}
      </section>
      {current?.loading && !current.data && <p class="muted" role="status">Fetching…</p>}
      {current?.error && <div class="notice" role="alert">That could not be fetched: {current.error}</div>}
      <div class="inline-panel">
        {(panel === "citations" || panel === "influential") && citations.data && (
          <CitationList
            key={panel}
            data={citations.data}
            ctx={ctx}
            initialShow={panel === "influential" ? "influential" : "all"}
            onNavigate={(changes) => void citations.load(changes, true)}
            busy={citations.loading}
            onClose={close}
          />
        )}
        {panel === "references" && references.data && (
          <CitationList data={references.data} ctx={ctx} onNavigate={(changes) => void references.load(changes, true)} busy={references.loading} onClose={close} />
        )}
        {panel === "similar" && similar.data && (
          <>
            <Workbench data={similar.data} ctx={{ ...ctx, busy: similar.loading }} onNavigate={(changes) => void similar.load(changes, true)} />
            <div class="button-row">
              <button type="button" class="link-button" onClick={close}>Close this list</button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

const TEXT_HELD: Record<string, string> = {
  fulltext: "Semantic Scholar holds the full text, so “search inside papers” can find passages in it.",
  abstract: "Semantic Scholar holds the abstract only; the body is not searchable.",
  none: "Semantic Scholar holds no text of this paper.",
};

export function PaperDetail({ paper, ctx }: { paper: PaperDetailOutput; ctx: ShellContext }) {
  const fields = paper.s2_fields_of_study.length > 0 ? paper.s2_fields_of_study.map((f) => f.category) : paper.fields_of_study;
  const published = [paper.venue, paper.volume ? `vol. ${paper.volume}` : null, paper.pages ? `pp. ${paper.pages}` : null, paper.publication_date].filter(Boolean).join(", ");
  return (
    <div class="detail-container">
      {paper.matched && (
        <p class="results-subtitle">
          Best match for the title “{paper.matched.query}”{paper.matched.score != null && ` · match score ${paper.matched.score.toFixed(1)}`}. Check the title and year: a loose match still returns a paper.
        </p>
      )}
      <h1 class="detail-title">
        {paper.title}
        {paper.year && <span class="detail-year"> ({paper.year})</span>}
      </h1>
      <div class="detail-subtitle-row">
        {paper.types.map((t) => <span class="type-badge" key={t}>{typeLabel(t)}</span>)}
        {paper.open_access && <span class="badge badge-green">Open access{paper.license ? ` · ${paper.license}` : ""}</span>}
      </div>
      {published && <p class="results-subtitle">{published}</p>}

      <Around paper={paper} ctx={ctx} />

      {paper.tldr && (
        <section class="detail-section">
          <h3>TLDR</h3>
          <p class="abstract-text">{paper.tldr}</p>
          <p class="muted card-footnote">A one-sentence summary written by Semantic Scholar's model, not by the authors.</p>
        </section>
      )}

      {paper.authors.length > 0 && (
        <section class="detail-section">
          <h3>Authors</h3>
          <p>
            {paper.authors.map((a, i) => (
              <>
                {i > 0 && ", "}
                {a.id ? (
                  <a key={a.id} href={`https://www.semanticscholar.org/author/${a.id}`} target="_blank" rel="noopener noreferrer" title={`Author ID ${a.id}`}>{a.name}</a>
                ) : (
                  a.name
                )}
              </>
            ))}
          </p>
        </section>
      )}

      <section class="detail-section">
        <h3>Abstract</h3>
        {paper.abstract ? <p class="abstract-text">{paper.abstract}</p> : <p class="muted">Semantic Scholar has no abstract for this paper.</p>}
      </section>

      {fields.length > 0 && (
        <section class="detail-section">
          <h3>Fields of study</h3>
          <div class="tags-container">{fields.map((f) => <span class="tag" key={f}>{f}</span>)}</div>
        </section>
      )}

      <section class="detail-section">
        <h3>Full text and links</h3>
        <ul class="plain-list">
          {paper.pdf_url && (
            <li class="id-row">
              <a href={paper.pdf_url} target="_blank" rel="noopener noreferrer" class="external-link">Open-access PDF{paper.license ? ` (${paper.license})` : ""}</a>
            </li>
          )}
          {paper.full_text && (
            <li class="id-row">
              <a href={paper.full_text.url} target="_blank" rel="noopener noreferrer" class="external-link">Full text through your library ({paper.full_text.via})</a>
            </li>
          )}
          {paper.doi && (
            <li class="id-row">
              <span>DOI <a href={doiUrl(paper.doi)} target="_blank" rel="noopener noreferrer" class="external-link">{paper.doi}</a></span>
              <CopyButton text={paper.doi} label="DOI" />
            </li>
          )}
          <li class="id-row">
            <span>
              Semantic Scholar ID <code>{paper.id}</code> · <a href={paper.url} target="_blank" rel="noopener noreferrer">View on semanticscholar.org</a>
            </span>
            <CopyButton text={paper.id} label="ID" />
          </li>
        </ul>
        {paper.text_availability && TEXT_HELD[paper.text_availability] && <p class="muted card-footnote">{TEXT_HELD[paper.text_availability]}</p>}
        <ExportButtons id={paper.id} ctx={ctx} />
      </section>

      {paper.external_ids.length > 0 && (
        <section class="detail-section">
          <h3>Identifiers</h3>
          <dl class="detail-facts">
            {paper.external_ids.map(({ name, value }) => (
              <>
                <dt key={`${name}-t`}>{name}</dt>
                <dd key={`${name}-d`}><code>{value}</code></dd>
              </>
            ))}
          </dl>
        </section>
      )}

      {paper.bibtex && (
        <section class="detail-section">
          <h3>BibTeX from Semantic Scholar</h3>
          <pre class="file-preview">{paper.bibtex}</pre>
          <div class="button-row">
            <CopyButton text={paper.bibtex} label="BibTeX" />
            <span class="muted">Semantic Scholar's own entry. “Export BibTeX” above makes a fuller one, with the DOI and abstract.</span>
          </div>
        </section>
      )}
    </div>
  );
}
