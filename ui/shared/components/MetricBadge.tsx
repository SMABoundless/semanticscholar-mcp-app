import { formatNumber } from "../utils/format";

interface MetricBadgeProps {
  label: string;
  value?: string | number;
  /** Given when pressing the badge opens something. The badge is then a button with a caret, so it reads as one. */
  onClick?: () => void;
  /** Whether what the badge opens is open */
  open?: boolean;
  title?: string;
  disabled?: boolean;
}

export function MetricBadge({ label, value, onClick, open, title, disabled }: MetricBadgeProps) {
  const display = typeof value === "number" ? formatNumber(value) : value;
  if (!onClick) {
    return (
      <span class="badge badge-metric" title={title}>
        <span class="metric-label">{label}</span>
        {display}
      </span>
    );
  }
  return (
    <button type="button" class={`badge badge-metric badge-button${open ? " is-open" : ""}`} aria-expanded={Boolean(open)} title={title} disabled={disabled} onClick={onClick}>
      <span class="metric-label">{label}</span>
      {display}
      <span class="badge-caret" aria-hidden="true">▾</span>
    </button>
  );
}
