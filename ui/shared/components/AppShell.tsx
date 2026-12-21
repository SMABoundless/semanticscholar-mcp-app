import type { ComponentChildren } from "preact";
import { useState, useEffect, useRef } from "preact/hooks";
import { App } from "@modelcontextprotocol/ext-apps";
import { BrandNote, categoryOf } from "./BrandBar";
import { CopyButton } from "./CopyButton";
import { FoldStrip, FoldStripStatic } from "./FoldStrip";
import { summarize } from "../utils/summary";
import { foldKey, recallFold, rememberFold, startsOpen } from "../utils/fold-state";

const BODY_ID = "view-body";
/** A view taller than this gets a second "Hide" button at its foot */
const TALL_VIEW_PX = 700;

export interface ShellContext {
  /**
   * Re-run the same query with some arguments changed, e.g. { offset: 20 } or
   * { sort: "citationCount:desc", offset: 0 }. Undefined when the host does not let the app call tools.
   */
  navigate?: (changes: Record<string, unknown>) => void;
  /** True while another page is being fetched. */
  busy: boolean;
  /**
   * Hands a text file to the host to save. Resolves false when the host
   * refuses, the user cancels, or the host has no download support.
   */
  download: (file: { filename: string; mimeType: string; text: string }) => Promise<boolean>;
  /**
   * Calls another of the server's tools and gives back its data, without
   * changing what this view shows. Undefined when the host does not let the
   * app call tools.
   */
  callTool?: <R>(name: string, args: Record<string, unknown>) => Promise<{ data: R | null; error: string | null }>;
}

interface AppShellProps<T> {
  /** The tool this view renders; used to re-run it when paging. */
  toolName: string;
  children: (data: T, ctx: ShellContext) => ComponentChildren;
}

interface ToolResultLike {
  isError?: boolean;
  // unknown, not an object type: ext-apps 2.x types it that way
  structuredContent?: unknown;
  content?: { type: string; text?: string }[];
}

function resultText(result: ToolResultLike): string | undefined {
  return result.content?.find((c) => c.type === "text")?.text;
}

export function AppShell<T>({ toolName, children }: AppShellProps<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [canCallTools, setCanCallTools] = useState(false);
  const [blockedLink, setBlockedLink] = useState<string | null>(null);
  const [app] = useState(() => new App({ name: "Semantic Scholar", version: "0.8.0" }));
  const args = useRef<Record<string, unknown>>({});
  // Folding: every view can be shut to one labelled strip and opened again
  const [open, setOpen] = useState(() => startsOpen(toolName, document.documentElement.dataset.viewsStart));
  const [tall, setTall] = useState(false);
  const fold = useRef<{ key: string | null; recalled: boolean }>({ key: null, recalled: false });
  const strip = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);

  const applyOpen = (next: boolean) => {
    setOpen(next);
    rememberFold(fold.current.key, next);
  };
  /** Folding from the foot of a long view puts the reader back at the strip */
  const hideFromFoot = () => {
    applyOpen(false);
    strip.current?.focus();
    window.scrollTo({ top: 0 });
  };

  const applyResult = (result: ToolResultLike) => {
    if (result.isError) {
      setError(resultText(result) ?? "The request failed.");
    } else if (result.structuredContent) {
      setError(null);
      setData(result.structuredContent as T);
      // The first result names this view, so a choice made earlier can be restored
      if (!fold.current.recalled) {
        fold.current = { key: foldKey(toolName, args.current, app.getHostContext()?.toolInfo?.id), recalled: true };
        const remembered = recallFold(fold.current.key);
        if (remembered != null) setOpen(remembered);
      }
    } else {
      setError("The server returned no data to display.");
    }
  };

  useEffect(() => {
    // Handlers are registered before connecting so no notification is missed
    app.ontoolinput = (params) => {
      args.current = params.arguments ?? {};
    };
    app.ontoolresult = (result) => applyResult(result);
    app.connect()
      .then(() => setCanCallTools(Boolean(app.getHostCapabilities()?.serverTools)))
      .catch(() => setError("Could not connect to the host."));
  }, []);

  // Views run in a sandboxed frame that may not open links itself, so every
  // outside link is handed to the host. If the host refuses, the address is
  // shown so it can still be copied.
  const openLink = async (event: MouseEvent) => {
    const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    const url = anchor?.getAttribute("href") ?? "";
    if (!anchor || !/^https?:\/\//i.test(url)) return;
    event.preventDefault();
    try {
      const result = await app.openLink({ url });
      setBlockedLink(result.isError ? url : null);
    } catch {
      setBlockedLink(url);
    }
  };

  const download = async (file: { filename: string; mimeType: string; text: string }): Promise<boolean> => {
    try {
      const result = await app.downloadFile({
        contents: [{ type: "resource", resource: { uri: `file:///${file.filename}`, mimeType: file.mimeType, text: file.text } }],
      });
      return !result.isError;
    } catch {
      return false;
    }
  };

  const callTool = async <R,>(name: string, toolArgs: Record<string, unknown>): Promise<{ data: R | null; error: string | null }> => {
    try {
      const result: ToolResultLike = await app.callServerTool({ name, arguments: toolArgs });
      if (result.isError) return { data: null, error: resultText(result) ?? "The request failed." };
      if (!result.structuredContent) return { data: null, error: "The server returned no data." };
      return { data: result.structuredContent as R, error: null };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "The request failed." };
    }
  };

  const navigate = async (changes: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      const nextArgs = { ...args.current, ...changes };
      const result = await app.callServerTool({ name: toolName, arguments: nextArgs });
      args.current = nextArgs;
      applyResult(result);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load that page.");
    } finally {
      setBusy(false);
    }
  };

  const { category, label } = categoryOf(toolName, data);
  const shellClass = `app-shell cat-${category}`;
  const folded = data != null && !open;

  // A folded view needs no room around its strip
  useEffect(() => {
    document.body.classList.toggle("is-folded", folded || (!data && !error));
  }, [folded, data, error]);

  // Long views get a second "Hide" at the foot, so folding does not mean scrolling back up
  useEffect(() => {
    setTall(open && (body.current?.offsetHeight ?? 0) > TALL_VIEW_PX);
  }, [open, data]);

  if (!data) {
    // Loading takes one line, the height of a folded view, so the page does
    // not jump when the result arrives. A failure is short and shown in full.
    return (
      <div class={shellClass} onClick={openLink}>
        <FoldStripStatic label={label} title={error ? "Could not load" : "Loading…"} busy={!error} />
        {error && <div class="error">{error}</div>}
      </div>
    );
  }
  return (
    <div class={shellClass} onClick={openLink}>
      <FoldStrip
        label={label}
        summary={summarize(toolName, data, args.current)}
        open={open}
        onToggle={() => applyOpen(!open)}
        controls={BODY_ID}
        buttonRef={strip}
      />
      {/* Hidden, not removed: ticked works and the page reached survive folding */}
      <div id={BODY_ID} class="fold-body" ref={body} hidden={!open}>
        <BrandNote />
        {error && <div class="error">{error}</div>}
        {blockedLink && (
          <div class="notice" role="status">
            The link could not be opened from here. Copy it instead: <code>{blockedLink}</code>{" "}
            <CopyButton text={blockedLink} />
          </div>
        )}
        {children(data, { navigate: canCallTools ? navigate : undefined, busy, download, callTool: canCallTools ? callTool : undefined })}
        {tall && (
          <div class="fold-foot">
            <button type="button" class="copy-button" onClick={hideFromFoot} aria-label="Hide this view">
              <span class="fold-chevron is-up" aria-hidden="true" /> Hide
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
