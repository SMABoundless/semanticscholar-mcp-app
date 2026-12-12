import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { PaperOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { PaperCard } from "./PaperCard";
import { SelectionBar } from "./SelectionBar";
import { MAX_SELECTED, toggleSelected } from "../utils/selection";

interface PaperListProps {
  papers: PaperOutput[];
  ctx: ShellContext;
  emptyMessage: string;
  /** The number of the first paper, when the list is one page of a longer one */
  start?: number;
  /** Whether the whole list is on show, so the select button says "all" and not "page" */
  whole?: boolean;
  /** The pager, placed under the list */
  children?: ComponentChildren;
}

/**
 * A list of paper cards. Shared by every view that lists papers. Each card
 * has a checkbox; ticked papers stay ticked while paging and can be exported
 * together from the bar above the list.
 */
export function PaperList({ papers, ctx, emptyMessage, start = 1, whole, children }: PaperListProps) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  if (papers.length === 0) {
    return (
      <>
        <div class="empty-state">
          <p>{emptyMessage}</p>
        </div>
        {children}
      </>
    );
  }
  const full = selected.size >= MAX_SELECTED;
  return (
    <>
      <SelectionBar
        pageIds={papers.map((p) => p.id)}
        selected={selected}
        onChange={setSelected}
        ctx={ctx}
        selectLabel={whole ? "Select all" : undefined}
        unselectLabel={whole ? "Unselect all" : undefined}
      />
      <ol class="results-list numbered-list" start={start}>
        {papers.map((paper, i) => (
          <li key={paper.id || `${i}-${paper.title}`} class="numbered-item">
            <PaperCard
              paper={paper}
              ctx={ctx}
              selected={selected.has(paper.id)}
              onToggle={paper.id ? () => setSelected((s) => toggleSelected(s, paper.id)) : undefined}
              selectionFull={full}
            />
          </li>
        ))}
      </ol>
      {children}
    </>
  );
}
