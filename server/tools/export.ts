import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { EXPORT_FORMATS, EXPORT_MAX_PAPERS } from "../constants.js";
import type { ExportOutput } from "../output-types.js";
import { dedupePapers, exportFile } from "../services/export.js";
import { num } from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { lastPapers, papersById } from "../services/store.js";
import { PaperIdSchema } from "./papers.js";

/** A file with more records than this is left out of the text reply unless asked for, so it does not swamp the conversation */
export const INLINE_FILE_MAX_RECORDS = 100;

export function registerExportTools(server: McpServer): void {
  registerAppTool(server, "export_papers", {
    title: "Export Papers",
    description: `Export papers as a citation file: RIS (Zotero, EndNote, Mendeley, Covidence, Rayyan), BibTeX (LaTeX) or CSV (a spreadsheet). Exports the most recent list of papers any tool returned, or the papers named by ID.

Args:
  - format (string): ris (default), bibtex or csv
  - paper_ids (string[], optional): papers to export (up to ${EXPORT_MAX_PAPERS}), in any form paper_get accepts. Leave out to export the most recent results: the last search, citation list, recommendations, author's papers or batch. After paper_search_bulk that is the whole batch, up to 1,000 papers. A call that failed leaves no list: after a failed search there is nothing to export until one succeeds.
  - include_abstracts (boolean): include abstracts (default true)
  - include_file (boolean, optional): put the file's text in the reply. Defaults to true for up to ${INLINE_FILE_MAX_RECORDS} records and false above that, where the view's Download button is the way to save it.

Returns: the file, with a count of records and of repeats removed. Each record carries authors, venue, year, volume and pages where known, DOI, arXiv ID and PMID, the abstract and a link; CSV adds citation counts, the TLDR summary and a full-text link.

Limits to tell the user about: author names are turned into "Surname, Given" by rule, and a group's name ("The RESPOND Study Group") is kept whole. The rule is wrong for some names, such as a family name of two words.`,
    inputSchema: z.object({
      format: z.enum(EXPORT_FORMATS).default("ris").describe("ris, bibtex or csv"),
      paper_ids: z.array(PaperIdSchema).min(1).max(EXPORT_MAX_PAPERS).optional().describe(`Papers to export (up to ${EXPORT_MAX_PAPERS}). Leave out to export the most recent results.`),
      include_abstracts: z.boolean().default(true).describe("Include abstracts (default true)"),
      include_file: z.boolean().optional().describe(`Put the file's text in the reply (default: only up to ${INLINE_FILE_MAX_RECORDS} records)`),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/export-papers.html" } },
  }, async ({ format, paper_ids, include_abstracts, include_file }) => {
    try {
      const gathered = paper_ids && paper_ids.length > 0 ? await papersById(paper_ids) : { papers: lastPapers(), notFound: [] };
      const { papers, removed } = dedupePapers(gathered.papers);
      const file = exportFile(papers, format, include_abstracts);
      const output: ExportOutput = {
        format, filename: file.filename, mime_type: file.mimeType, content: file.content, records: papers.length,
        abstracts: include_abstracts, duplicates_removed: removed, not_found: gathered.notFound, exported_at: new Date().toISOString(),
      };
      const notFound = gathered.notFound.length > 0 ? `Not known to Semantic Scholar, so not in the file: ${gathered.notFound.join(", ")}` : null;
      if (papers.length === 0) return toolResult(notFound ?? "Nothing to export. Run a search first, or name the papers with paper_ids.", output);
      const inline = include_file ?? papers.length <= INLINE_FILE_MAX_RECORDS;
      const lines = [`${file.label} export: ${num(papers.length)} record${papers.length === 1 ? "" : "s"}, as ${file.filename}.`];
      if (removed > 0) lines.push(`${num(removed)} repeated record${removed === 1 ? "" : "s"} removed.`);
      if (notFound) lines.push(notFound);
      if (!include_abstracts) lines.push("Abstracts left out.");
      lines.push(inline ? `\n${file.content}` : `The file is not repeated here because it is long. The view's Download button saves it; pass include_file=true to have its text in the reply.`);
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error);
    }
  });
}
