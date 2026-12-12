import type { OffsetPage } from "../../../server/output-types";
import { pageRange } from "../utils/format";

interface PagerProps {
  page: OffsetPage;
  /** Re-runs the query with changed arguments. When omitted (host cannot run tools from the app), only the position is shown. */
  onNavigate?: (changes: Record<string, unknown>) => void;
  busy?: boolean;
}

/** Semantic Scholar pages by offset: Prev and Next move `offset` by one page. */
export function Pager({ page, onNavigate, busy }: PagerProps) {
  const { offset, count, limit, next } = page;
  if (count === 0 || (offset === 0 && next === null)) return null;
  return (
    <div class="pagination">
      {onNavigate && (
        <button disabled={busy || offset <= 0} onClick={() => onNavigate({ offset: Math.max(0, offset - limit) })}>
          Prev
        </button>
      )}
      <span class="page-info">{busy ? "Loading…" : pageRange(page)}</span>
      {onNavigate && (
        <button disabled={busy || next === null} onClick={() => onNavigate({ offset: next })}>
          Next
        </button>
      )}
    </div>
  );
}
