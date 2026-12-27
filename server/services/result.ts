import { errorMessage } from "./s2-client.js";
import { forgetList } from "./store.js";

interface TextContent {
  type: "text";
  text: string;
  [key: string]: unknown;
}

/** A tool result: text for the model, and the same data in structured form for the view. */
export function toolResult<T extends object>(
  text: string,
  data: T
): { content: TextContent[]; structuredContent: Record<string, unknown> } {
  return {
    content: [{ type: "text", text }],
    structuredContent: data as unknown as Record<string, unknown>,
  };
}

/** `what` names the thing asked for, for a "not found" message: e.g. "paper DOI:10.1/x". */
export function toolError(error: unknown, what?: string): { isError: true; content: TextContent[] } {
  return { isError: true, content: [{ type: "text", text: errorMessage(error, what) }] };
}

/**
 * As toolError, for a tool whose papers become the most recent list. That
 * list is forgotten, so an export after the failure cannot pass off an
 * earlier search's papers as this one's. A request refused before anything
 * is asked of Semantic Scholar leaves the list as it was.
 */
export function listError(error: unknown, what?: string): { isError: true; content: TextContent[] } {
  forgetList();
  return toolError(error, what);
}

/** The same, for a failure in the tool's own words. */
export function listFailure(text: string): { isError: true; content: TextContent[] } {
  forgetList();
  return { isError: true, content: [{ type: "text", text }] };
}

/** Every tool only reads from Semantic Scholar. */
export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;
