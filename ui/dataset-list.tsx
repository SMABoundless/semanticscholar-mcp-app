import { render } from "preact";
import { useState } from "preact/hooks";
import type { DatasetFilesOutput, DatasetListOutput, DatasetSummary, DatasetUpdatesOutput } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { FilesPanel, UpdatesPanel } from "./shared/components/DatasetPanels";
import { earlierReleases, releaseDate } from "./shared/utils/datasets";
import { formatNumber } from "./shared/utils/format";
import { useLoader } from "./shared/utils/loader";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

type Panel = "files" | "updates";

/**
 * One dataset: what it is, and two things that open under it when asked for.
 * Its files and links, and the changes since an earlier release.
 */
function DatasetCard({ dataset, release, earlier, ctx }: { dataset: DatasetSummary; release: string; earlier: string[]; ctx: ShellContext }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [from, setFrom] = useState(earlier[0] ?? "");
  const files = useLoader<DatasetFilesOutput>(ctx, "dataset_files");
  const updates = useLoader<DatasetUpdatesOutput>(ctx, "dataset_updates");
  const can = Boolean(ctx.callTool);
  const busy = files.loading || updates.loading;

  const loadFiles = () => void files.load({ dataset: dataset.name, release });
  const loadUpdates = (start: string) => void updates.load({ dataset: dataset.name, from_release: start, to_release: release });
  const open = (which: Panel) => {
    if (panel === which) {
      setPanel(null);
      return;
    }
    setPanel(which);
    if (which === "files" && !files.data) loadFiles();
  };
  const current = panel === "files" ? files : panel === "updates" ? updates : null;
  const close = (
    <div class="button-row">
      <button type="button" class="link-button" onClick={() => setPanel(null)}>Close</button>
    </div>
  );

  return (
    <li class="card dataset-card">
      <div class="card-title dataset-name">{dataset.name}</div>
      <p class="card-abstract">{dataset.description || "Semantic Scholar gives no description."}</p>
      {can && (
        <div class="card-actions">
          <button type="button" class={`copy-button${panel === "files" ? " is-active" : ""}`} aria-expanded={panel === "files"} disabled={busy && panel !== "files"} onClick={() => open("files")}>
            Files and links
          </button>
          {earlier.length > 0 && (
            <button type="button" class={`copy-button${panel === "updates" ? " is-active" : ""}`} aria-expanded={panel === "updates"} disabled={busy && panel !== "updates"} onClick={() => open("updates")}>
              Changes since an earlier release
            </button>
          )}
        </div>
      )}
      {panel === "updates" && (
        <div class="sort-row dataset-from">
          <label class="sort-label" for={`from-${dataset.name}`}>My copy is at</label>
          <select id={`from-${dataset.name}`} class="release-select" value={from} onChange={(e) => setFrom((e.target as HTMLSelectElement).value)}>
            {earlier.map((r) => <option key={r} value={r}>{releaseDate(r)}</option>)}
          </select>
          <button type="button" class="copy-button" disabled={busy || !from} onClick={() => loadUpdates(from)}>
            {updates.loading ? "Fetching…" : `Show the changes up to ${releaseDate(release)}`}
          </button>
        </div>
      )}
      {dataset.readme && (
        <details class="expandable">
          <summary>Documentation: what a record holds, the licence and how to cite</summary>
          <pre class="file-preview">{dataset.readme}</pre>
        </details>
      )}
      {current?.loading && !current.data && <p class="muted" role="status">Fetching…</p>}
      {current?.error && <div class="notice" role="alert">{current.error}</div>}
      {panel === "files" && files.data && (
        <div class="inline-panel">
          <FilesPanel data={{ ...files.data, readme: null, description: "" }} ctx={ctx} onRefresh={loadFiles} busy={files.loading}>{close}</FilesPanel>
        </div>
      )}
      {panel === "updates" && updates.data && (
        <div class="inline-panel">
          <UpdatesPanel data={updates.data} ctx={ctx} onRefresh={() => loadUpdates(updates.data!.start_release)} busy={updates.loading}>{close}</UpdatesPanel>
        </div>
      )}
    </li>
  );
}

function DatasetList({ data, ctx }: { data: DatasetListOutput; ctx: ShellContext }) {
  const isLatest = data.latest === data.release;
  const earlier = earlierReleases(data.releases, data.release);
  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{formatNumber(data.datasets.length)} dataset{data.datasets.length === 1 ? "" : "s"} for download</h2>
        <p class="results-subtitle">
          Release of {releaseDate(data.release)}
          {data.releases.length > 0 && <> · {isLatest ? "the latest" : "not the latest"} of {formatNumber(data.releases.length)} releases</>}
        </p>
      </header>

      {!isLatest && data.latest && (
        <div class="notice" role="status">
          This is an older release. The latest is {releaseDate(data.latest)}.{" "}
          {ctx.navigate && <button type="button" class="link-button" disabled={ctx.busy} onClick={() => ctx.navigate!({ release: "latest" })}>Show the latest</button>}
        </div>
      )}

      {ctx.navigate && data.releases.length > 1 && (
        <div class="sort-row">
          <label class="sort-label" for="release">Release</label>
          <select id="release" class="release-select" value={data.release} disabled={ctx.busy} onChange={(e) => ctx.navigate!({ release: (e.target as HTMLSelectElement).value })}>
            {data.releases.map((r) => <option key={r} value={r}>{releaseDate(r)}{r === data.latest ? " (latest)" : ""}</option>)}
          </select>
        </div>
      )}

      <p class="muted dataset-how">
        Each dataset is the whole of Semantic Scholar's corpus for one kind of record, as gzip-compressed files with one JSON record to a line.
        They are for running your own analysis over everything; to look papers up, ask for a search. Nothing is downloaded from here until you choose to.
      </p>

      {data.datasets.length === 0 ? (
        <div class="empty-state"><p>Semantic Scholar lists no datasets in this release.</p></div>
      ) : (
        <ul class="dataset-list">
          {data.datasets.map((d) => <DatasetCard key={`${data.release}-${d.name}`} dataset={d} release={data.release} earlier={earlier} ctx={ctx} />)}
        </ul>
      )}

      {data.readme && (
        <details class="expandable">
          <summary>Semantic Scholar's note on these datasets and their terms of use</summary>
          <pre class="file-preview">{data.readme}</pre>
        </details>
      )}
    </div>
  );
}

render(
  <AppShell<DatasetListOutput> toolName="dataset_list">{(data, ctx) => <DatasetList data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
