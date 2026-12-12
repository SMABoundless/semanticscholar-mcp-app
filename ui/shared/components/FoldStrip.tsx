import type { Ref } from "preact";
import type { ViewSummary } from "../utils/summary";

interface FoldStripProps {
  /** The kind of record the view shows, e.g. Works */
  label: string;
  summary: ViewSummary;
  open: boolean;
  onToggle: () => void;
  /** The id of the element the strip shows and hides */
  controls: string;
  buttonRef?: Ref<HTMLButtonElement>;
}

/**
 * The strip at the top of every view. Clicking it anywhere folds the view to
 * this one line, or opens it again. Folded, it says what was asked for, the
 * headline result and any warning, so a reader can tell the views apart
 * without opening them. Open, the view below says all that itself, so the
 * strip keeps only its title.
 */
export function FoldStrip({ label, summary, open, onToggle, controls, buttonRef }: FoldStripProps) {
  return (
    <button
      type="button"
      ref={buttonRef}
      class={`fold-strip${open ? " is-open" : ""}`}
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
    >
      <span class="fold-chevron" aria-hidden="true" />
      <span class="brand-cat">{label}</span>
      <span class="fold-main">
        <span class="fold-title" title={summary.title}>{summary.title}</span>
        {!open && summary.facts.length > 0 && (
          <span class="fold-facts">
            {summary.facts.map((fact) => <span class="fold-fact" key={fact}>{fact}</span>)}
          </span>
        )}
        {!open && summary.alerts.map((alert) => (
          <span class={`badge status-${alert.tone}`} key={alert.text}>{alert.text}</span>
        ))}
      </span>
      {/* The button's expanded state already tells a screen reader this */}
      <span class="fold-action" aria-hidden="true">{open ? "Hide" : "Show"}</span>
    </button>
  );
}

/** The same strip while there is nothing to open yet: loading, or a failure. */
export function FoldStripStatic({ label, title, busy }: { label: string; title: string; busy?: boolean }) {
  return (
    <div class="fold-strip is-static" role="status" aria-busy={busy}>
      {busy ? <span class="fold-spinner" aria-hidden="true" /> : <span class="fold-chevron" aria-hidden="true" />}
      <span class="brand-cat">{label}</span>
      <span class="fold-main"><span class="fold-title">{title}</span></span>
    </div>
  );
}
