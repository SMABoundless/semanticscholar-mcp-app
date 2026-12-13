import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { viewSettings, withViewSettings } from "../services/view-settings.js";

const UI_DIR = path.join(import.meta.dirname, "..", "..", "ui");

/** One view per tool, named for it */
export const UI_FILES = [
  "paper-search", "paper-search-bulk", "paper-match", "paper-autocomplete", "paper-get", "paper-batch",
  "paper-citations", "paper-references", "paper-authors",
  "author-search", "author-get", "author-batch", "author-papers",
  "recommendations-for-paper", "recommendations-from-lists", "snippet-search", "check-references", "cluster-papers", "snowball-papers", "export-papers",
  "dataset-list", "dataset-files", "dataset-updates",
];

export function registerAllUiResources(server: McpServer): void {
  const { start } = viewSettings();
  for (const name of UI_FILES) {
    const uri = `ui://semanticscholar/${name}.html`;
    registerAppResource(server, `Semantic Scholar ${name}`, uri, {}, async () => {
      const html = await fs.readFile(path.join(UI_DIR, `${name}.html`), "utf-8");
      return {
        contents: [{
          uri,
          mimeType: RESOURCE_MIME_TYPE,
          // The page carries the installation's choice of folded or open views
          text: withViewSettings(html, start),
          // Views run in a sandboxed frame. Without this permission the copy
          // buttons' clipboard writes silently do nothing.
          _meta: { ui: { permissions: { clipboardWrite: {} } } },
        }],
      };
    });
  }
}
