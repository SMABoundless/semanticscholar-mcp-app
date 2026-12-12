import { useState } from "preact/hooks";
import type { ShellContext } from "../components/AppShell";

export interface Loader<T> {
  data: T | null;
  /** The arguments the data was fetched with */
  args: Record<string, unknown>;
  loading: boolean;
  error: string | null;
  /** Fetches with these arguments. With `merge`, they are laid over the ones last used, as paging does. */
  load: (args: Record<string, unknown>, merge?: boolean) => Promise<void>;
  clear: () => void;
}

/**
 * Fetches another tool's result for showing inside a view, such as a paper's
 * citations under the paper. The view it sits in is left as it is.
 */
export function useLoader<T>(ctx: ShellContext | undefined, tool: string): Loader<T> {
  const [state, setState] = useState<{ data: T | null; args: Record<string, unknown>; loading: boolean; error: string | null }>({
    data: null, args: {}, loading: false, error: null,
  });
  const load = async (args: Record<string, unknown>, merge = false) => {
    if (!ctx?.callTool || state.loading) return;
    const next = merge ? { ...state.args, ...args } : args;
    setState((s) => ({ ...s, loading: true, error: null }));
    const result = await ctx.callTool<T>(tool, next);
    setState((s) => (result.data ? { data: result.data, args: next, loading: false, error: null } : { ...s, loading: false, error: result.error ?? "The request failed." }));
  };
  return { ...state, load, clear: () => setState({ data: null, args: {}, loading: false, error: null }) };
}
