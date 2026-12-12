import { useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { DatasetFile, DatasetFilesOutput, DatasetUpdatesOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { type Expiry, type SavedFile, allFiles, expiry, filesScript, formatBytes, linkList, releaseDate, sizeSummary, updatesScript } from "../utils/datasets";
import { formatNumber } from "../utils/format";

/** Files listed before "Show all" */
const FILES_SHOWN = 12;

/** The date and time in the reader's own zone and words. */
function localTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
  } catch {
    return iso;
  }
}

/**
 * The line about how long the links work, and what to do when they no longer
 * do. A view can sit in a conversation for weeks, so it checks the time it is
 * opened at, not the time the links were fetched.
 */
function LinkLife({ expiresAt, life, onRefresh, busy }: { expiresAt: string | null; life: Expiry; onRefresh?: () => void; busy?: boolean }) {
  if (life.expired) {
    return (
      <div class="notice" role="status">
        These links stopped working on {localTime(expiresAt!)}, so they are not offered here.{" "}
        {onRefresh ? (
          <button type="button" class="link-button" onClick={onRefresh} disabled={busy}>{busy ? "Fetching…" : "Fetch new links"}</button>
        ) : (
          "Ask for the files again to get new ones."
        )}
      </div>
    );
  }
  return (
    <p class="muted dataset-life">
      {expiresAt ? <>The links work until {localTime(expiresAt)} ({life.left}). After that, ask again for new ones.</> : "The links work for a limited time. If one is refused, ask again for new ones."}
    </p>
  );
}

/** Saving the links: as a script that downloads them, as a plain list, or to the clipboard. */
function LinkActions({ files, script, listName, ctx }: { files: DatasetFile[]; script: SavedFile; listName: string; ctx: ShellContext }) {
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const [saved, setSaved] = useState<string | null>(null);
  const save = async (file: { filename: string; mimeType: string; text: string }) => {
    setState("saving");
    const ok = await ctx.download(file);
    setState(ok ? "idle" : "failed");
    setSaved(ok ? file.filename : null);
  };
  const links = linkList(files);
  return (
    <>
      <div class="button-row">
        <button type="button" class="primary-button" disabled={state === "saving"} onClick={() => save({ filename: script.filename, mimeType: "text/x-shellscript", text: script.text })}>
          Save download script
        </button>
        <button type="button" class="copy-button" disabled={state === "saving"} onClick={() => save({ filename: listName, mimeType: "text/plain", text: links })}>
          Save list of links
        </button>
        <CopyButton text={links} label={files.length === 1 ? "link" : `all ${formatNumber(files.length)} links`} />
      </div>
      {saved && state === "idle" && (
        <p class="muted dataset-life" role="status">
          Saved <code>{saved}</code>.{saved.endsWith(".sh") && <> In a terminal, run <code>sh {saved}</code> in the folder you want the files in.</>}
        </p>
      )}
      {state === "failed" && (
        <div class="notice" role="status">The file could not be saved from here. Copy the links instead and paste them into a download manager or a text file.</div>
      )}
    </>
  );
}

/** How long the links still work, as of the moment the view was opened. */
function useLinkLife(expiresAt: string | null): Expiry {
  const [now] = useState(() => Date.now());
  return expiry(expiresAt, now);
}

function FileTable({ files, dead }: { files: DatasetFile[]; dead?: boolean }) {
  const [all, setAll] = useState(false);
  if (files.length === 0) return <p class="muted">No files.</p>;
  const shown = all ? files : files.slice(0, FILES_SHOWN);
  return (
    <>
      <table class="results-table file-table">
        <thead>
          <tr><th class="num">No.</th><th>File</th><th class="num">Size</th>{!dead && <th>Link</th>}</tr>
        </thead>
        <tbody>
          {shown.map((f, i) => (
            <tr key={f.url}>
              <td class="num">{i + 1}</td>
              <td class="file-name">{f.name}</td>
              <td class="num">{f.bytes != null ? formatBytes(f.bytes) : "not known"}</td>
              {!dead && (
                <td class="file-links">
                  <a href={f.url} target="_blank" rel="noopener noreferrer">Download</a> <CopyButton text={f.url} label="link" />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!all && files.length > FILES_SHOWN && (
        <button type="button" class="copy-button" onClick={() => setAll(true)}>Show all {formatNumber(files.length)} files</button>
      )}
    </>
  );
}

function Documentation({ text, open }: { text: string | null; open?: boolean }) {
  if (!text) return null;
  return (
    <details class="expandable" open={open}>
      <summary>Documentation: what a record holds, the licence and how to cite</summary>
      <pre class="file-preview">{text}</pre>
    </details>
  );
}

interface PanelProps {
  ctx: ShellContext;
  /** Fetches the links again, when the host lets the view ask */
  onRefresh?: () => void;
  busy?: boolean;
  /** Extra controls under the heading, such as a button that closes the panel */
  children?: ComponentChildren;
}

/** One dataset of one release: its files, their links, and its documentation. */
export function FilesPanel({ data, ctx, onRefresh, busy, children }: PanelProps & { data: DatasetFilesOutput }) {
  const life = useLinkLife(data.expires_at);
  return (
    <div class="results-container">
      <header class="results-header">
        <h2><span class="dataset-name">{data.dataset}</span>: {sizeSummary(data.files)}</h2>
        <p class="results-subtitle">Release of {releaseDate(data.release)}{data.description && <> · {data.description}</>}</p>
      </header>
      {children}
      {data.files.length === 0 ? (
        <div class="empty-state"><p>Semantic Scholar lists no files for this dataset in this release.</p></div>
      ) : (
        <>
          <LinkLife expiresAt={data.expires_at} life={life} onRefresh={onRefresh} busy={busy} />
          {!life.expired && <LinkActions files={data.files} script={filesScript(data)} listName={`links-${data.dataset}-${data.release}.txt`} ctx={ctx} />}
          <FileTable files={data.files} dead={life.expired} />
          <p class="muted table-note">
            Each file is gzip-compressed, with one JSON record to a line.
            {!life.expired && <> The script downloads them one after another with curl into a folder
            named <code>{data.dataset}-{data.release}</code>; run again, it skips the files already there. Nothing is downloaded until you run it or press a link.</>}
          </p>
        </>
      )}
      <Documentation text={data.readme} />
    </div>
  );
}

/** The changes to one dataset between two releases, a step for each release in between. */
export function UpdatesPanel({ data, ctx, onRefresh, busy, children }: PanelProps & { data: DatasetUpdatesOutput }) {
  const files = allFiles(data);
  const life = useLinkLife(data.expires_at);
  return (
    <div class="results-container">
      <header class="results-header">
        <h2><span class="dataset-name">{data.dataset}</span>: changes from {releaseDate(data.start_release)} to {releaseDate(data.end_release)}</h2>
        <p class="results-subtitle">{formatNumber(data.steps.length)} step{data.steps.length === 1 ? "" : "s"}, one for each release · {sizeSummary(files)}</p>
      </header>
      {children}
      {files.length === 0 ? (
        <div class="empty-state"><p>Semantic Scholar lists no changes between these releases.</p></div>
      ) : (
        <>
          <LinkLife expiresAt={data.expires_at} life={life} onRefresh={onRefresh} busy={busy} />
          {!life.expired && <LinkActions files={files} script={updatesScript(data)} listName={`links-${data.dataset}-updates-${data.start_release}-to-${data.end_release}.txt`} ctx={ctx} />}
          <p class="muted dataset-how">
            Apply the steps in order. In each, first add the records in the update files, putting each in place of any record with the same key;
            then remove the records named in the delete files. The dataset's documentation names its key.
          </p>
          <ol class="step-list">
            {data.steps.map((step, i) => (
              <li class="card step-card" key={`${step.from_release}-${step.to_release}`}>
                <div class="card-title"><span class="group-number">{i + 1}</span> {releaseDate(step.from_release)} to {releaseDate(step.to_release)}</div>
                {step.update_files.length + step.delete_files.length === 0 ? (
                  <p class="card-meta">No changes in this step.</p>
                ) : (
                  <>
                    <details class="expandable">
                      <summary>To add or replace: {sizeSummary(step.update_files)}</summary>
                      <FileTable files={step.update_files} dead={life.expired} />
                    </details>
                    <details class="expandable">
                      <summary>To remove: {sizeSummary(step.delete_files)}</summary>
                      <FileTable files={step.delete_files} dead={life.expired} />
                    </details>
                  </>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
