import type { FilterNote } from "../../../server/output-types";

/** The filters a search was run with, as one line under its heading. */
export function FilterLine({ filters, extra = [] }: { filters: FilterNote[]; extra?: (string | null | false | undefined)[] }) {
  const parts = [...filters.map((f) => (f.value === "yes" ? f.label : `${f.label}: ${f.value}`)), ...extra.filter((e): e is string => Boolean(e))];
  if (parts.length === 0) return null;
  return <p class="results-subtitle">{parts.join(" · ")}</p>;
}

interface ToggleRowProps {
  label: string;
  options: { label: string; active: boolean; changes: Record<string, unknown>; title?: string }[];
  onNavigate: (changes: Record<string, unknown>) => void;
  busy: boolean;
}

/** A row of buttons that re-run the query with something changed: a sort order, a filter. */
export function ToggleRow({ label, options, onNavigate, busy }: ToggleRowProps) {
  return (
    <div class="sort-row" role="group" aria-label={label}>
      <span class="sort-label">{label}</span>
      {options.map((o) => (
        <button
          key={o.label}
          type="button"
          class={`copy-button${o.active ? " is-active" : ""}`}
          aria-pressed={o.active}
          title={o.title}
          disabled={busy}
          onClick={() => onNavigate(o.changes)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
