// How views first appear in the host: folded to one labelled strip, or open.
//
// A conversation that runs several searches fills with views. Folded, each is
// one line saying what it holds, and opens on a click. The choice belongs to
// the installation, like the full-text link setting.

export type ViewsStart = "folded" | "open";

export interface ViewSettings {
  start: ViewsStart;
  /** Said in the startup log when the setting could not be used */
  warning: string | null;
}

export function viewSettings(env: Record<string, string | undefined> = process.env): ViewSettings {
  const raw = env.VIEWS_START?.trim().toLowerCase();
  if (!raw || raw === "folded") return { start: "folded", warning: null };
  if (raw === "open") return { start: "open", warning: null };
  return {
    start: "folded",
    warning: `VIEWS_START is "${env.VIEWS_START}", which is not "folded" or "open". Views will start folded.`,
  };
}

/** Writes the choice on a view's page, where the view reads it as it starts. */
export function withViewSettings(html: string, start: ViewsStart): string {
  return html.replace(/<html\b/i, `<html data-views-start="${start}"`);
}
