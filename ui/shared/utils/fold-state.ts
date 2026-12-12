// Whether views start folded, and remembering which ones the reader opened.

/** Views whose whole purpose is a button, so folding them only adds a click. */
const ALWAYS_OPEN = new Set(["export_papers"]);

/**
 * True when this view should start open. The server writes the installation's
 * choice on the page as data-views-start; without it, views start folded.
 */
export function startsOpen(toolName: string, setting: string | undefined): boolean {
  return ALWAYS_OPEN.has(toolName) || setting === "open";
}

const STORE = "semanticscholar-view-folds";
/** Enough for a long conversation; older entries are dropped first. */
export const MAX_REMEMBERED = 200;

/** A short, stable hash of a string. */
function hash(value: string): string {
  let h = 5381;
  for (let i = 0; i < value.length; i++) h = ((h << 5) + h + value.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Names one tool call, so its view can be found again after the host reloads
 * it. null when the host does not say which call made the view: then nothing
 * is remembered, since two views could be mistaken for each other.
 */
export function foldKey(toolName: string, args: Record<string, unknown>, callId: unknown): string | null {
  if (typeof callId !== "string" && typeof callId !== "number") return null;
  return `${toolName}|${callId}|${hash(JSON.stringify(args))}`;
}

/** Adds or replaces one entry, newest last, dropping the oldest past the limit. */
export function withFold(
  entries: Record<string, boolean>,
  key: string,
  open: boolean,
  max: number = MAX_REMEMBERED,
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(entries)) if (k !== key) next[k] = v;
  next[key] = open;
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) delete next[k];
  return next;
}

// A sandboxed frame may be refused storage altogether; then nothing is
// remembered and every view simply starts in its default state.
function load(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORE) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

/** What the reader last chose for this view; null when nothing is remembered. */
export function recallFold(key: string | null): boolean | null {
  if (!key) return null;
  const value = load()[key];
  return typeof value === "boolean" ? value : null;
}

export function rememberFold(key: string | null, open: boolean): void {
  if (!key) return;
  try {
    window.localStorage.setItem(STORE, JSON.stringify(withFold(load(), key, open)));
  } catch {
    // No storage: the choice lasts as long as the view does
  }
}
