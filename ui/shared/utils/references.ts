// What the reference check view works out for itself. Pure, so it can be tested without a browser.
import type { CheckReferencesOutput, CheckedReference } from "../../../server/output-types";

/**
 * The papers safe to export without a second look: found by identifier or a
 * likely title match, and not marked retracted. Possible matches are left for
 * the reader to tick by hand.
 */
export function confidentPaperIds(results: CheckedReference[]): string[] {
  return [...new Set(results.filter((r) => r.paper?.id && (r.status === "matched" || r.status === "likely") && !r.title_says_retracted).map((r) => r.paper!.id))];
}

/** The tally shown above the list. */
export function summaryOf(results: CheckedReference[]): CheckReferencesOutput["summary"] {
  const count = (status: CheckedReference["status"]) => results.filter((r) => r.status === status).length;
  return {
    total: results.length, matched: count("matched"), likely: count("likely"), possible: count("possible"),
    not_found: count("not_found"), unchecked: count("unchecked"), errors: count("error"),
  };
}

/**
 * Lays the results of a second call over the references the first one did not
 * reach. `more` holds one result per unchecked reference, in the same order;
 * each keeps the number it had in the list.
 */
export function mergeChecked(results: CheckedReference[], more: CheckedReference[]): CheckedReference[] {
  let next = 0;
  return results.map((r) => {
    if (r.status !== "unchecked" || next >= more.length) return r;
    const fresh = more[next++];
    return fresh.input === r.input ? { ...fresh, index: r.index } : r;
  });
}
