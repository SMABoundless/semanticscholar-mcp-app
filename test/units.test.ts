// The pure parts: reading IDs, shaping records, citation files, folded labels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { S2Error, errorMessage, idPath, normalizePaperId, retryWait, throttle } from "../server/services/s2-client.js";
import { BRIEF_ENTRIES_CHARS, FULL_ENTRIES_CHARS, LIST_ABSTRACT_CHARS, boundedList, dropContained, filterNotes, forList, kindOf, offsetPage, pageLine, paperBrief, paperEntry, toAuthor, toCitation, toPaper, toPaperDetail } from "../server/services/papers.js";
import { bibtexKey, bibtexKeys, bibtexVerbatim, csvCell, dedupePapers, exportFile, pageRange, surnameFirst, texEscape, toBibtex, toCsv, toRis } from "../server/services/export.js";
import { readFullTextConfig } from "../server/services/full-text.js";
import { decodeEntities, plainText, stripMarkup } from "../server/services/text.js";
import { groupSnippets } from "../server/tools/snippets.js";
import { normalizeAuthorId } from "../server/tools/authors.js";
import { UI_FILES } from "../server/resources/ui-resources.js";
import { SUMMARIZED_TOOLS, summarize } from "../ui/shared/utils/summary.js";
import { categoryOf } from "../ui/shared/components/BrandBar.js";
import { markTerms, queryTerms, typeLabel } from "../ui/shared/utils/format.js";
import { author, paper, sha } from "./helpers/harness.js";

test("paper IDs are read in the shapes people paste them", () => {
  const cases: [string, string][] = [
    ["10.18653/v1/N19-1361", "DOI:10.18653/v1/N19-1361"],
    ["https://doi.org/10.18653/v1/N19-1361", "DOI:10.18653/v1/N19-1361"],
    ["doi:10.18653/v1/N19-1361", "DOI:10.18653/v1/N19-1361"],
    ["https://arxiv.org/abs/1904.01608v2", "ARXIV:1904.01608"],
    ["https://arxiv.org/pdf/1904.01608.pdf", "ARXIV:1904.01608"],
    ["arXiv:1904.01608", "ARXIV:1904.01608"],
    ["pmid: 19872477", "PMID:19872477"],
    ["https://pubmed.ncbi.nlm.nih.gov/19872477/", "PMID:19872477"],
    ["PMC2323736", "PMCID:2323736"],
    ["pmcid:PMC2323736", "PMCID:2323736"],
    ["PMCID:2323736", "PMCID:2323736"],
    ["https://pmc.ncbi.nlm.nih.gov/articles/PMC2323736/", "PMCID:2323736"],
    ["corpusid:102483154", "CorpusId:102483154"],
    ["https://www.semanticscholar.org/paper/Structural-Scaffolds/95EBE37C856E914B760BC5DB63561F461EC444CC", "95ebe37c856e914b760bc5db63561f461ec444cc"],
    [" 95ebe37c856e914b760bc5db63561f461ec444cc ", "95ebe37c856e914b760bc5db63561f461ec444cc"],
    ["ACL:W12-3903", "ACL:W12-3903"],
    ["something else", "something else"],
  ];
  for (const [given, want] of cases) assert.equal(normalizePaperId(given), want, given);
  assert.equal(normalizeAuthorId("https://www.semanticscholar.org/author/Arman-Cohan/2527954"), "2527954");
  assert.equal(normalizeAuthorId(" 2527954 "), "2527954");
});

test("an ID keeps its colon and slashes in an address, and nothing that would end the path", () => {
  assert.equal(idPath("DOI:10.18653/v1/N19-1361"), "DOI:10.18653/v1/N19-1361");
  assert.equal(idPath("URL:https://arxiv.org/abs/1904.01608?x=1#y"), "URL:https://arxiv.org/abs/1904.01608%3Fx%3D1%23y");
});

test("a retry waits as long as the server asks, or doubles, up to a limit", () => {
  const before = { ...throttle };
  Object.assign(throttle, { backoffMs: 1000, maxWaitMs: 20_000 });
  try {
    assert.equal(retryWait(0, null), 1000);
    assert.equal(retryWait(2, null), 4000);
    assert.equal(retryWait(0, "3"), 3000);
    assert.equal(retryWait(0, "600"), 20_000);
    assert.equal(retryWait(1, "soon"), 2000, "a value that is not a number of seconds is ignored");
  } finally {
    Object.assign(throttle, before);
  }
});

test("a failure is explained in terms the reader can act on", () => {
  const key = process.env.SEMANTICSCHOLAR_API_KEY;
  const other = process.env.S2_API_KEY;
  delete process.env.SEMANTICSCHOLAR_API_KEY;
  delete process.env.S2_API_KEY;
  try {
    assert.match(errorMessage(new S2Error(404, "Paper not found"), "paper with the ID DOI:10.1/x"), /no paper with the ID DOI:10\.1\/x/);
    assert.match(errorMessage(new S2Error(429, "Too Many Requests")), /without an API key/);
    assert.match(errorMessage(new S2Error(400, "Unrecognized or unsupported fields: [x]")), /HTTP 400\): Unrecognized or unsupported fields/);
    assert.match(errorMessage(new S2Error(503, "")), /not answering/);
    process.env.SEMANTICSCHOLAR_API_KEY = "k";
    assert.match(errorMessage(new S2Error(429, "Too Many Requests")), /even after waiting/);
    assert.match(errorMessage(new S2Error(403, "Forbidden")), /working key/);
  } finally {
    if (key === undefined) delete process.env.SEMANTICSCHOLAR_API_KEY;
    else process.env.SEMANTICSCHOLAR_API_KEY = key;
    if (other !== undefined) process.env.S2_API_KEY = other;
  }
});

test("a paper is shaped from what Semantic Scholar returns", () => {
  const p = toPaper(paper(7, { externalIds: { DOI: "10.1234/example.7", PubMedCentral: "2323736", CorpusId: 1007 }, journal: { volume: " 12 ", pages: "\n  10-20\n" } }));
  assert.equal(p.id, sha(7));
  assert.equal(p.corpus_id, 1007);
  assert.deepEqual(p.authors, [{ id: "507", name: "Ada Example7" }, { id: null, name: "Ben Sample" }]);
  assert.equal(p.pmcid, "PMC2323736");
  assert.equal(p.volume, "12");
  assert.equal(p.pages, "10-20");
  assert.equal(p.pdf_url, "https://example.org/7.pdf");
  assert.equal(p.tldr, "Paper 7 in one sentence.");
  assert.equal(p.venue_type, "journal");

  // An open-access copy that may not be linked to comes back with an empty address
  const noPdf = toPaper(paper(1, { openAccessPdf: { url: "", status: null } }));
  assert.equal(noPdf.pdf_url, null);
  assert.equal(noPdf.open_access, true);

  // A reference outside the corpus has a title and nothing else
  const bare = toPaper({ paperId: null, title: "A book that is not in the corpus" });
  assert.equal(bare.id, "");
  assert.equal(bare.url, "");
  assert.equal(bare.citation_count, 0);
  assert.deepEqual(bare.authors, []);
  assert.match(paperEntry(bare, 1), /Not in Semantic Scholar's corpus/);
  assert.doesNotMatch(paperEntry(bare, 1), /Citations/, "no count is claimed for a paper outside the corpus");
});

test("the kind of publication follows the venue type before the publication types", () => {
  const base = toPaper(paper(1));
  assert.equal(kindOf(base), "article");
  assert.equal(kindOf({ ...base, venue_type: "conference", types: ["JournalArticle", "Conference"] }), "conference");
  assert.equal(kindOf({ ...base, venue: "arXiv.org", venue_type: null, types: [] }), "preprint");
  assert.equal(kindOf({ ...base, types: ["Book"] }), "book");
  assert.equal(kindOf({ ...base, types: ["BookSection"] }), "book-chapter");
  assert.equal(kindOf({ ...base, venue: null, venue_type: null, types: [], arxiv: null }), "other");
  assert.equal(kindOf({ ...base, venue: null, venue_type: null, types: [], arxiv: "2101.00001" }), "preprint");
});

test("a list carries a long abstract cut at a word; the paper itself is left whole", () => {
  const long = toPaper(paper(1, { abstract: "word ".repeat(400).trim() }));
  const listed = forList(long);
  assert.equal(listed.abstract_truncated, true);
  assert.ok(listed.abstract!.length <= LIST_ABSTRACT_CHARS + 1);
  assert.ok(listed.abstract!.endsWith("word…"));
  assert.equal(long.abstract_truncated, false);
  assert.equal(long.abstract!.length, 1999);
  const short = toPaper(paper(2));
  assert.equal(forList(short), short);
});

test("a paper on its own carries its identifiers, fields, BibTeX and what text is held", () => {
  const d = toPaperDetail(paper(3, {
    s2FieldsOfStudy: [{ category: "Computer Science", source: "external" }, { category: "Computer Science", source: "s2-fos-model" }, { category: "Linguistics", source: "s2-fos-model" }],
    citationStyles: { bibtex: "@Article{X,\n title = {T}\n}\n" },
    textAvailability: "fulltext",
    matchScore: 164.8,
  }), "Example paper");
  assert.deepEqual(d.s2_fields_of_study.map(f => f.category), ["Computer Science", "Linguistics"]);
  assert.equal(d.bibtex, "@Article{X,\n title = {T}\n}");
  assert.equal(d.text_availability, "fulltext");
  assert.equal(d.license, "CCBY");
  assert.deepEqual(d.matched, { query: "Example paper", score: 164.8 });
  assert.ok(d.external_ids.some(e => e.name === "DOI" && e.value === "10.1234/example.3"));
  assert.equal(toPaperDetail(paper(3)).matched, null);
});

test("a citation keeps each citing passage once, with what it is for", () => {
  const edge = {
    citingPaper: paper(4),
    isInfluential: true,
    intents: ["background", "methodology"],
    contexts: ["A.", "A. B.", "C used the method."],
    contextsWithIntent: [
      { context: "A.", intents: ["background"] },
      { context: "A. B.", intents: ["background"] },
      { context: "C used the method.", intents: ["methodology"] },
    ],
  };
  const c = toCitation(edge, "citations");
  assert.equal(c.paper.id, sha(4));
  assert.equal(c.influential, true);
  assert.deepEqual(c.contexts, [{ text: "A. B.", intents: ["background"] }, { text: "C used the method.", intents: ["methodology"] }]);
  // An older reply has the passages without their intents
  assert.deepEqual(toCitation({ citedPaper: paper(5), contexts: ["Only text."] }, "references").contexts, [{ text: "Only text.", intents: [] }]);
  assert.equal(toCitation({ citedPaper: paper(5) }, "references").paper.id, sha(5));
  assert.deepEqual(dropContained([{ text: "same", intents: [] }, { text: "same", intents: [] }]).length, 2, "equal passages are not contained in one another");
});

test("a page knows where it sits, with or without a total", () => {
  assert.deepEqual(offsetPage({ total: 95, offset: 10, next: 20 }, 10, 10, 10), { total: 95, offset: 10, count: 10, limit: 10, next: 20 });
  assert.deepEqual(offsetPage({ offset: 90 }, 5, 10, 90, 95), { total: 95, offset: 90, count: 5, limit: 10, next: null });
  assert.deepEqual(offsetPage({ offset: 0, next: 50 }, 50, 50, 0, null), { total: null, offset: 0, count: 50, limit: 50, next: 50 });
  assert.equal(offsetPage({ offset: 0, next: 50 }, 0, 50, 0).next, null, "an empty page has no next page");
  assert.equal(pageLine({ total: 95, offset: 10, count: 10, limit: 10, next: 20 }, "papers"), "Showing 11–20 of 95 papers. Pass offset=20 for the next page.");
  assert.equal(pageLine({ total: null, offset: 0, count: 3, limit: 10, next: null }, "papers"), "Showing 1–3 papers.");
  assert.equal(pageLine({ total: 0, offset: 0, count: 0, limit: 10, next: null }, "papers"), "No papers found.");
  assert.deepEqual(filterNotes([["Year", "2020-"], ["Venue", undefined], ["Open-access PDF only", true], ["Cited at least", 0], ["Off", false]]),
    [{ label: "Year", value: "2020-" }, { label: "Open-access PDF only", value: "yes" }, { label: "Cited at least", value: "0" }]);
});

test("a short list is written out whole, with nothing added", () => {
  const items = ["a", "b", "c"];
  const text = boundedList(items, { first: 11, full: (s, n) => `${n}. ${s}`, brief: (s, n) => `${n} ${s}`, more: "MORE" });
  assert.equal(text, "11. a\n\n---\n\n12. b\n\n---\n\n13. c");
});

test("a long list is given in full, then in one line each, then counted, and says so first", () => {
  const items = Array.from({ length: 1000 }, (_, i) => i);
  const full = (i: number, n: number): string => `### ${n}. ${"x".repeat(990)}`;
  const brief = (i: number, n: number): string => `${n}. ${"y".repeat(95)}`;
  const text = boundedList(items, { first: 101, full, brief, more: "Ask for fewer." });
  const inFull = (text.match(/^### /gm) ?? []).length;
  const inBrief = (text.match(/^\d+\. y/gm) ?? []).length;
  assert.equal(inFull, Math.floor(FULL_ENTRIES_CHARS / 1000), "full entries stop at their share");
  assert.ok(inBrief > 100 && inBrief <= BRIEF_ENTRIES_CHARS / 95, `${inBrief} lines`);
  const last = 100 + inFull + inBrief;
  assert.ok(text.startsWith(`This list is too long to give whole: 101–${100 + inFull} in full, ${101 + inFull}–${last} in one line each, and ${last + 1}–1,100 are not listed here. Ask for fewer.`), text.slice(0, 200));
  assert.match(text, new RegExp(`…and ${1000 - inFull - inBrief} more, not listed here\\.$`));
  assert.ok(text.length < FULL_ENTRIES_CHARS + BRIEF_ENTRIES_CHARS + 2000, `${text.length} characters`);

  // One entry longer than the whole share is still given, and the rest follow in lines
  const huge = boundedList([1, 2, 3], { full: () => "z".repeat(FULL_ENTRIES_CHARS + 5), brief: (_, n) => `${n}. short`, more: "M" });
  assert.ok(huge.startsWith("This list is too long to give whole: 1 in full, 2–3 in one line each. M"));
  assert.match(huge, /In one line each:\n2\. short\n3\. short$/);
});

test("a paper in one line carries what is needed to ask for it", () => {
  const p = toPaper(paper(4, { citationCount: 1284 }));
  const line = paperBrief(p, 7, "influential");
  assert.ok(line.startsWith(`7. ${p.title} (${p.year}) — `), line);
  assert.match(line, / — cited 1,284 — influential — ID: `0{39}4`$/);
  assert.doesNotMatch(line, /\n/);
  assert.match(paperBrief(toPaper({ title: "A book outside the corpus" }), 1), /not in Semantic Scholar's corpus$/);
});

test("an author profile is shaped, with ORCID and DBLP where known", () => {
  const a = toAuthor(author(1, { externalIds: { ORCID: "0000-0002-1825-0097", DBLP: ["Ada Example"] }, affiliations: [" University of Examples ", ""] }));
  assert.deepEqual([a.id, a.orcid, a.dblp, a.affiliations], ["501", "0000-0002-1825-0097", "Ada Example", ["University of Examples"]]);
  assert.equal(toAuthor({ authorId: "9", name: null }).name, "Unnamed author");
});

test("names are turned surname first, and pages split", () => {
  assert.equal(surnameFirst("Arman Cohan"), "Cohan, Arman");
  assert.equal(surnameFirst("Madeleine van Zuylen"), "van Zuylen, Madeleine");
  assert.equal(surnameFirst("Martin Luther King Jr."), "King, Martin Luther, Jr.");
  assert.equal(surnameFirst("Cohan, Arman"), "Cohan, Arman");
  assert.equal(surnameFirst("Plato"), "Plato");
  assert.deepEqual(pageRange("5998-6008"), { first: "5998", last: "6008" });
  assert.deepEqual(pageRange("e4375"), { first: "e4375", last: null });
  assert.deepEqual(pageRange(null), { first: null, last: null });
});

test("RIS, BibTeX and CSV carry the paper", () => {
  const off = readFullTextConfig({ FULL_TEXT_LINKS: "off" });
  const p = toPaper(paper(7, { title: "Costs & benefits of 100% open_access", publicationVenue: { name: "NeurIPS", type: "conference" }, venue: "NeurIPS" }));
  const ris = toRis([p]);
  for (const line of ["TY  - CONF", "TI  - Costs & benefits of 100% open_access", "AU  - Example7, Ada", "AU  - Sample, Ben", "T2  - NeurIPS", "PY  - 2022", "DA  - 2022/01/15",
    "VL  - 12", "SP  - 10", "EP  - 20", "AB  - An abstract about topic 7.", "DO  - 10.1234/example.7", `AN  - ${sha(7)}`, "DB  - Semantic Scholar", "UR  - https://doi.org/10.1234/example.7", "ER  - "]) {
    assert.ok(ris.split("\r\n").includes(line), line);
  }
  assert.ok(!toRis([p], false).includes("AB  -"), "abstracts can be left out");

  const bib = toBibtex([p]);
  assert.match(bib, new RegExp(`^@inproceedings\\{example2022-${sha(7).slice(0, 8)},`));
  assert.ok(bib.includes("title = {{Costs \\& benefits of 100\\% open\\_access}}"));
  assert.ok(bib.includes("author = {Example7, Ada and Sample, Ben}"));
  assert.ok(bib.includes("booktitle = {NeurIPS}"));
  assert.ok(bib.includes("pages = {10--20}"));
  assert.ok(bib.includes("eprint = {2101.00007}"));
  assert.equal(bibtexKey({ ...p, authors: [] }), `anon2022-${sha(7).slice(0, 8)}`);
  assert.equal(texEscape("a\\b{c}~^"), "a\\textbackslash{}b\\{c\\}\\textasciitilde{}\\textasciicircum{}");

  const [header, row] = toCsv([p], true, off).split("\r\n");
  const cells = header.split(",");
  assert.equal(cells[0], "s2_paper_id");
  assert.equal(cells[cells.length - 1], "abstract");
  assert.ok(!header.includes("full_text"));
  assert.ok(row.startsWith(`${sha(7)},1007,conference,Costs & benefits of 100% open_access,Ada Example7; Ben Sample,NeurIPS,2022,`));
  assert.ok(!toCsv([p], false, off).split("\r\n")[0].includes("abstract"));
  assert.equal(csvCell('He said "hi", twice'), '"He said ""hi"", twice"');
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)", "a cell that reads as a formula is made plain text");

  const file = exportFile([p], "bibtex", true, new Date("2026-12-12T10:00:00Z"));
  assert.deepEqual([file.filename, file.mimeType, file.label], ["semantic-scholar-export-2026-12-12.bib", "application/x-bibtex", "BibTeX"]);
  assert.equal(toRis([]), "");
});

test("a paper is exported once, whether it repeats by ID or by DOI", () => {
  const a = toPaper(paper(1));
  const sameDoi = { ...toPaper(paper(2)), doi: "10.1234/EXAMPLE.1" };
  const { papers, removed } = dedupePapers([a, a, sameDoi, toPaper(paper(3))]);
  assert.deepEqual(papers.map(p => p.id), [sha(1), sha(3)]);
  assert.equal(removed, 2);
});

test("passages are grouped by paper, papers in the order of their best passage", () => {
  const groups = groupSnippets([
    { score: 0.9, paper: { corpusId: "11", title: "First", authors: ["A One", "B Two"], openAccessInfo: { license: "CCBY", status: "GOLD" } }, snippet: { text: " One. ", snippetKind: "body", section: "Methods" } },
    { score: 0.8, paper: { corpusId: 22, title: "Second", authors: [{ name: "C Three" }] }, snippet: { text: "Two.", snippetKind: "abstract" } },
    { score: 0.7, paper: { corpusId: "11", title: "First" }, snippet: { text: "Three.", snippetKind: "body", section: "Results" } },
    { score: 0.6, paper: { corpusId: "33", title: "No text" }, snippet: { text: "  " } },
  ]);
  assert.deepEqual(groups.map(g => [g.id, g.snippets.length]), [["CorpusId:11", 2], ["CorpusId:22", 1]]);
  assert.deepEqual(groups[0].authors, ["A One", "B Two"]);
  assert.deepEqual(groups[1].authors, ["C Three"]);
  assert.deepEqual(groups[0].snippets[0], { text: "One.", kind: "body", section: "Methods", score: 0.9 });
  assert.equal(groups[0].url, "https://api.semanticscholar.org/CorpusID:11");
  assert.equal(groups[0].license, "CCBY");
});

test("the words of a query are marked in a passage", () => {
  assert.deepEqual(queryTerms("How does the citation intent classif work?"), ["citation", "intent", "classif", "work"]);
  const runs = markTerms("Citation-intent classification, and recitation.", ["citation", "classif"]);
  assert.deepEqual(runs.filter(r => r.hit).map(r => r.text), ["Citation", "classification"]);
  assert.equal(runs.map(r => r.text).join(""), "Citation-intent classification, and recitation.", "nothing is lost");
  assert.deepEqual(markTerms("plain", []), [{ text: "plain", hit: false }]);
  assert.deepEqual(markTerms("a (b) c", ["(b"]).map(r => r.text).join(""), "a (b) c", "a term with special characters does no harm");
  assert.equal(typeLabel("JournalArticle"), "Journal article");
  assert.equal(typeLabel("Review"), "Review");
});

test("every view has a page, a label and a folded summary", () => {
  assert.equal(UI_FILES.length, 23);
  for (const name of UI_FILES) {
    assert.ok(existsSync(new URL(`../ui/${name}.html`, import.meta.url)), `ui/${name}.html`);
    assert.ok(existsSync(new URL(`../ui/${name}.tsx`, import.meta.url)), `ui/${name}.tsx`);
    const tool = name.replace(/-/g, "_");
    assert.ok(SUMMARIZED_TOOLS.includes(tool), `${tool} has a summary`);
    assert.notEqual(categoryOf(tool).label, "", tool);
  }
  assert.equal(SUMMARIZED_TOOLS.length, UI_FILES.length);
});

test("folded labels say what was asked and what came back", () => {
  const page = { total: 1234, offset: 10, count: 10, limit: 10, next: 20 };
  assert.deepEqual(summarize("paper_search", { query: "citation intent", filters: [], page, papers: [] }),
    { title: "Search: “citation intent”", facts: ["1,234 papers", "showing 11–20"], alerts: [] });
  assert.deepEqual(summarize("paper_search", { query: "zzz", filters: [], page: { total: 0, offset: 0, count: 0, limit: 10, next: null }, papers: [] }).alerts,
    [{ tone: "warn", text: "Nothing found" }]);
  const detail = toPaperDetail(paper(7));
  assert.deepEqual(summarize("paper_get", detail), { title: "Example paper 7", facts: ["Ada Example7 et al.", "2022", "70 citations"], alerts: [] });
  const cites = { direction: "citations", paper: { id: sha(7), title: "Example paper 7", year: 2022, citation_count: 398, influential_citation_count: 41, reference_count: 30, url: "" },
    page: { total: 398, offset: 0, count: 50, limit: 50, next: 50 }, filter: { intent: null, influential_only: false }, fetched: 50,
    counts: { background: 20, methodology: 12, result: 3, influential: 5, with_context: 30 }, citations: [] };
  assert.deepEqual(summarize("paper_citations", cites), { title: "Citing: “Example paper 7”", facts: ["cited 398 times", "41 influential", "50 fetched"], alerts: [] });
  assert.deepEqual(summarize("paper_batch", { papers: [detail], not_found: ["DOI:10.0/x"] }), { title: "Papers by ID", facts: ["1 paper"], alerts: [{ tone: "warn", text: "1 not found" }] });
  assert.deepEqual(summarize("recommendations_from_lists", { mode: "lists", pool: null, positive: [{ id: "a", title: "A", year: 1 }, { id: "b", title: null, year: null }], negative: [{ id: "c", title: null, year: null }], papers: [detail] }),
    { title: "Recommendations from 2 examples, 1 to avoid", facts: ["1 paper", "recent papers"], alerts: [] });
  assert.deepEqual(summarize("snippet_search", { query: "attention weights", filters: [], count: 3, groups: [{}, {}] }), { title: "Passages: “attention weights”", facts: ["3 passages", "from 2 papers"], alerts: [] });
  assert.deepEqual(summarize("export_papers", { format: "ris", records: 12, duplicates_removed: 1, not_found: [] }).facts, ["12 records", "1 repeats removed"]);
  assert.deepEqual(summarize("unknown_tool", {}), { title: "Result", facts: [], alerts: [] });
  assert.deepEqual(summarize("paper_get", null), { title: "Result", facts: [], alerts: [] }, "data in the wrong shape does not throw");
});

test("a group among the authors is one author, whole, in RIS and BibTeX", () => {
  const names = ["Paul Groth", "Oda T", "The RESPOND Study Group", "Smith and Jones Consortium", "Martin Luther King Jr.", "et al."];
  const p = toPaper(paper(7, { authors: names.map(name => ({ authorId: null, name })) }));
  assert.deepEqual(toRis([p]).split("\r\n").filter(l => l.startsWith("AU  - ")), [
    "AU  - Groth, Paul", "AU  - Oda, T", "AU  - The RESPOND Study Group", "AU  - Smith and Jones Consortium", "AU  - King, Martin Luther, Jr.",
  ]);
  // In braces, BibTeX neither turns the group's name round nor splits it at "and"
  const bib = toBibtex([p]);
  assert.ok(bib.includes("  author = {Groth, Paul and Oda, T and {The RESPOND Study Group} and {Smith and Jones Consortium} and King, Jr., Martin Luther and others},"), bib);
  assert.equal(bibtexKey({ ...p, authors: [{ id: null, name: "Miriam Di Nunzio" }] }), `dinunzio2022-${sha(7).slice(0, 8)}`);
  assert.equal(bibtexKey({ ...p, authors: [{ id: null, name: "on behalf of the Happy and Healthy Children Steering Group" }] }), `onbehalfofthehappyandhea2022-${sha(7).slice(0, 8)}`);
});

test("entities and a publisher's markup are taken out of what Semantic Scholar sends", () => {
  assert.equal(decodeEntities("Food, Culture &amp; Society &#8211; &#x41; &unknown;"), "Food, Culture & Society – A &unknown;");
  assert.equal(plainText("  Group &amp;\n Organization   Management "), "Group & Organization Management");
  assert.equal(plainText("We present <italic>VerifyML</italic>, a <b>secure</b> framework.<jats:p>Second.</jats:p>"), "We present VerifyML, a secure framework. Second.");
  // A formula given as TeX and as MathML is read once
  assert.equal(
    plainText('up to <inline-formula><tex-math notation="LaTeX">$1.7\\times$</tex-math><alternatives><mml:math><mml:mrow><mml:mn>1</mml:mn><mml:mo>.</mml:mo><mml:mn>7</mml:mn><mml:mo>×</mml:mo></mml:mrow></mml:math><inline-graphic xlink:href="x.gif"/></alternatives></inline-formula> faster'),
    "up to 1.7× faster",
  );
  // What only looks like markup is text
  for (const text of ["if a<b>c then d", "for all i<n and j>m", "x < y and y > z", "a <i and j> b", "p<0.05"]) assert.equal(stripMarkup(text), text);
  assert.equal(plainText("AT&T &lt; IBM"), "AT&T < IBM");

  const p = toPaper(paper(8, { venue: "Food &amp; Function", abstract: "On <italic>E. coli</italic>\n growth." }));
  assert.deepEqual([p.venue, p.abstract], ["Food & Function", "On E. coli growth."]);
  assert.ok(toRis([p]).includes("T2  - Food & Function"));
  assert.ok(toBibtex([p]).includes("journal = {Food \\& Function}"));
});

/** BibTeX's own count: every brace, whatever stands before it. True when none closes early and none is left open. */
function bracesBalance(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === "{") depth++;
    else if (c === "}" && --depth < 0) return false;
  }
  return depth === 0;
}

test("a brace without its partner cannot break the BibTeX file", () => {
  assert.equal(texEscape("evidence {Ministry, 2004) shows"), "evidence \\textbraceleft{}Ministry, 2004) shows");
  assert.equal(texEscape("a } b { c"), "a \\textbraceright{} b \\textbraceleft{} c");
  assert.equal(texEscape("{a {b} c"), "\\textbraceleft{}a \\{b\\} c");
  assert.equal(texEscape("paired {x} stay"), "paired \\{x\\} stay");
  const bib = toBibtex([toPaper(paper(7, { title: "Best-evidence {Ministry of Education, 2004) suggests", abstract: "An abstract with a stray } brace.", venue: "Journal {X" })), toPaper(paper(8))]);
  assert.ok(bracesBalance(bib), "every brace in the file has its partner");
  assert.ok(bib.includes("title = {{Best-evidence \\textbraceleft{}Ministry of Education, 2004) suggests}}"));
});

test("a citation key holds only letters, digits and the hyphen before the ID, and no two are the same", () => {
  const p = toPaper(paper(7));
  // Nothing from the ID that could end the key early or unbalance the entry
  assert.equal(bibtexKey({ ...p, id: "ab,c}d {e1234xyz" }), "example2022-abcde123");
  assert.equal(bibtexKey({ ...p, id: "" }), "example2022");
  assert.equal(bibtexKey({ ...p, id: " ,{}%#\\ " }), "example2022");
  // The same key twice would make BibTeX drop the second reference: here two IDs share their first eight characters
  assert.deepEqual(bibtexKeys([{ ...p, id: "" }, { ...p, id: "," }, { ...p, id: "abcdef0123" }, { ...p, id: "ABCDEF01ff" }, { ...p, id: "abcdef01,9" }]),
    ["example2022", "example2022a", "example2022-abcdef01", "example2022-ABCDEF01a", "example2022-abcdef01b"]);
  const bib = toBibtex([{ ...p, id: "abcdef01,}" }, { ...p, id: "abcdef01" }, { ...p, id: "" }]);
  assert.deepEqual([...bib.matchAll(/^@\w+\{(.*),$/gm)].map(m => m[1]), ["example2022-abcdef01", "example2022-abcdef01a", "example2022"]);
  assert.ok(bracesBalance(bib), "every brace in the file has its partner");
});

test("a DOI or an address is written as it stands, except a brace without its partner", () => {
  // Zotero, biblatex and LaTeX's link packages read these fields as they are, so "_", "%", "#", "&" and "~" must not gain a backslash
  assert.equal(bibtexVerbatim("10.1007/978-981-16-6034-4_13"), "10.1007/978-981-16-6034-4_13");
  assert.equal(bibtexVerbatim("https://example.org/~a_b?x=1&y=50%25#top"), "https://example.org/~a_b?x=1&y=50%25#top");
  assert.equal(bibtexVerbatim("10.1002/(SICI)1097-4571(199009)41:6<391::AID-ASI1>3.0.CO;2-9"), "10.1002/(SICI)1097-4571(199009)41:6<391::AID-ASI1>3.0.CO;2-9");
  assert.equal(bibtexVerbatim("10.1000/a{b}c"), "10.1000/a{b}c");
  // BibTeX counts the braces all the same; one with no partner is written the way a web address writes it
  assert.equal(bibtexVerbatim("10.1000/a{b"), "10.1000/a%7Bb");
  assert.equal(bibtexVerbatim("10.1000/a}b{c"), "10.1000/a%7Db%7Bc");
  const bib = toBibtex([
    toPaper(paper(7, { externalIds: { DOI: "10.1007/978-981-16-6034-4_13" } })),
    toPaper(paper(8, { externalIds: { DOI: "10.1000/a{b_c" }, venue: "Food & Function" }))
  ]);
  assert.ok(bib.includes("  doi = {10.1007/978-981-16-6034-4_13},"));
  assert.ok(bib.includes("  url = {https://doi.org/10.1007/978-981-16-6034-4_13}"));
  assert.ok(bib.includes("  doi = {10.1000/a%7Bb_c},"));
  assert.ok(bib.includes("  url = {https://doi.org/10.1000/a%7Bb_c}"));
  // Every other field is still escaped
  assert.ok(bib.includes("{Food \\& Function}"));
  assert.ok(bracesBalance(bib), "every brace in the file has its partner");
});
