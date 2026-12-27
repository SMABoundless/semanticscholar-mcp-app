// The whole path a host uses, with Semantic Scholar's replies canned:
// tool lookup, input checks, the request sent, and the result's two halves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { UI_FILES } from "../../server/resources/ui-resources.js";
import { EXPORT_MAX_PAPERS } from "../../server/constants.js";
import { BRIEF_ENTRIES_CHARS, FULL_ENTRIES_CHARS } from "../../server/services/papers.js";
import { FILE_HOST, author, ds, fileLink, fileSizes, get, paper, post, rec, sha, startHarness, textOf, type Harness, type Route } from "../helpers/harness.js";

async function withServer(routes: Route[], run: (h: Harness) => Promise<void>): Promise<void> {
  const h = await startHarness(routes);
  try {
    await run(h);
    assert.deepEqual(h.unmatched.map(c => `${c.method} ${c.url.pathname}${c.url.search}`), [], "every request had a canned reply");
  } finally {
    await h.close();
  }
}

async function call(h: Harness, name: string, args: Record<string, unknown>) {
  const result = await h.client.callTool({ name, arguments: args });
  return { result, text: textOf(result), data: result.structuredContent as any };
}

/** The most characters a list reply may run to: the two shares, and room for what stands above the list */
const LONGEST_TEXT = FULL_ENTRIES_CHARS + BRIEF_ENTRIES_CHARS + 3000;

const papers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => paper(from + i));

test("every tool has a view, and every view is served", async () => {
  await withServer([], async h => {
    const { tools } = await h.client.listTools();
    assert.equal(tools.length, 23);
    const { resources } = await h.client.listResources();
    const served = new Set(resources.map(r => r.uri));
    for (const tool of tools) {
      const uri = (tool._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri;
      assert.equal(uri, `ui://semanticscholar/${tool.name.replace(/_/g, "-")}.html`, tool.name);
      assert.ok(served.has(uri!), `${uri} is served`);
      assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
      assert.ok((tool.description ?? "").length > 80, `${tool.name} is described`);
    }
    assert.equal(resources.length, UI_FILES.length);
  });
});

test("the server introduces itself: every tool is named in its instructions", async () => {
  await withServer([], async h => {
    const instructions = h.client.getInstructions() ?? "";
    const { tools } = await h.client.listTools();
    for (const tool of tools) {
      // A whole name, so that paper_search does not pass for paper_search_bulk
      assert.match(instructions, new RegExp(`\\b${tool.name}\\b(?!_)`), `${tool.name} is in the instructions`);
    }
    assert.match(instructions, /first 1,000 results/);
    assert.match(instructions, /paper_batch for up to 500 IDs/);
    assert.match(instructions, /up to 50 references/);
    assert.match(instructions, /up to 50 seed papers/);
    assert.match(instructions, new RegExp(`up to ${EXPORT_MAX_PAPERS} papers by ID`));
    // Short, because every conversation carries it
    assert.ok(instructions.length < 2000, `${instructions.length} characters`);
  });
});

test("paper_search sends its filters under Semantic Scholar's names", async () => {
  const route = get("/paper/search", {
    query: "citation intent", year: "2019-", publicationDateOrYear: "2019-03:2020", venue: "ACL,NAACL", fieldsOfStudy: "Computer Science",
    publicationTypes: "Review", openAccessPdf: "", minCitationCount: "10", limit: "3", offset: "3", fields: /tldr/,
  });
  await withServer([{ name: "search", match: route, reply: { total: 95, offset: 3, next: 6, data: papers(1, 3) } }], async h => {
    const { text, data } = await call(h, "paper_search", {
      query: "citation intent", year: "2019-", publication_date: "2019-03:2020", venue: "ACL,NAACL", fields_of_study: "Computer Science",
      publication_types: "Review", open_access_pdf: true, min_citation_count: 10, limit: 3, offset: 3,
    });
    assert.deepEqual(data.page, { total: 95, offset: 3, count: 3, limit: 3, next: 6 });
    assert.equal(data.papers[0].tldr, "Paper 1 in one sentence.");
    assert.equal(data.filters.length, 7);
    assert.match(text, /Showing 4–6 of 95 papers\. Pass offset=6 for the next page\./);
    assert.match(text, /### 4\. Example paper 1/);
  });
});

test("paper_search leaves out filters that were not asked for, and sends the API key", async () => {
  const had = process.env.SEMANTICSCHOLAR_API_KEY;
  process.env.SEMANTICSCHOLAR_API_KEY = "test-key";
  try {
    const route = get("/paper/search", { query: "x", year: null, openAccessPdf: null, minCitationCount: null, venue: null });
    await withServer([{ name: "search", match: route, reply: { total: 0, offset: 0, data: [] } }], async h => {
      const { text, data } = await call(h, "paper_search", { query: "x" });
      assert.equal(data.papers.length, 0);
      assert.match(text, /No papers found/);
      assert.equal(h.calls[0].headers["x-api-key"], "test-key");
    });
  } finally {
    if (had === undefined) delete process.env.SEMANTICSCHOLAR_API_KEY;
    else process.env.SEMANTICSCHOLAR_API_KEY = had;
  }
});

test("paper_search refuses a page past what relevance search can reach, without asking", async () => {
  await withServer([], async h => {
    const { result, text } = await call(h, "paper_search", { query: "x", offset: 950, limit: 100 });
    assert.equal(result.isError, true);
    assert.match(text, /paper_search_bulk/);
    assert.equal(h.calls.length, 0);
  });
});

test("paper_search_bulk pages through a batch without asking twice, then follows the token", async () => {
  const first = { name: "first batch", match: get("/paper/search/bulk", { query: "a + b", sort: "citationCount:desc", token: null, fields: /^(?!.*tldr)/ }), reply: { total: 130, token: "T2", data: papers(1, 100) } };
  const second = { name: "second batch", match: get("/paper/search/bulk", { token: "T2" }), reply: { total: 130, token: null, data: papers(101, 130) } };
  await withServer([first, second], async h => {
    const args = { query: "a + b", sort: "citationCount:desc", limit: 60 };
    const one = await call(h, "paper_search_bulk", args);
    assert.deepEqual([one.data.total, one.data.batch_size, one.data.count, one.data.next], [130, 100, 60, { token: null, offset: 60 }]);
    const two = await call(h, "paper_search_bulk", { ...args, offset: 60 });
    assert.deepEqual([two.data.count, two.data.next], [40, { token: "T2", offset: 0 }]);
    assert.equal(two.data.papers[0].id, sha(61));
    assert.match(two.text, /Next page: token="T2", offset=0\./);
    assert.equal(h.calls.length, 1, "the second page came from the batch held");
    const three = await call(h, "paper_search_bulk", { ...args, token: "T2" });
    assert.deepEqual([three.data.count, three.data.next], [30, null]);
    assert.match(three.text, /This is the last page\./);
    assert.equal(h.calls.length, 2);

    // The whole batch is held for export, not only the page shown
    const file = await call(h, "export_papers", { format: "ris", include_file: false });
    assert.equal(file.data.records, 30);
  });
});

test("paper_match reads the reply's first match, and says so when nothing matches", async () => {
  const hit = { name: "match", match: get("/paper/search/match", { query: "Example paper 7" }), reply: { data: [paper(7, { matchScore: 164.8, citationStyles: { bibtex: "@Article{E7}" } })] } };
  const miss = { name: "no match", match: get("/paper/search/match", { query: "zzz" }), reply: { error: "Title match not found" }, status: 404 };
  await withServer([hit, miss], async h => {
    const found = await call(h, "paper_match", { query: "Example paper 7" });
    assert.equal(found.data.id, sha(7));
    assert.deepEqual(found.data.matched, { query: "Example paper 7", score: 164.8 });
    assert.equal(found.data.bibtex, "@Article{E7}");
    const none = await call(h, "paper_match", { query: "zzz" });
    assert.equal(none.result.isError, true);
    assert.match(none.text, /No paper matched the title "zzz"/);
  });
});

test("paper_autocomplete lists suggestions", async () => {
  const route = { name: "autocomplete", match: get("/paper/autocomplete", { query: "struct" }), reply: { matches: [{ id: sha(1), title: "Structural scaffolds", authorsYear: "Cohan et al., 2019" }] } };
  await withServer([route], async h => {
    const { data, text } = await call(h, "paper_autocomplete", { query: "struct" });
    assert.deepEqual(data.matches, [{ id: sha(1), title: "Structural scaffolds", authors_year: "Cohan et al., 2019", url: `https://www.semanticscholar.org/paper/${sha(1)}` }]);
    assert.match(text, /Structural scaffolds/);
  });
});

test("paper_get turns what was pasted into an ID, and explains an unknown one", async () => {
  const known = { name: "paper", match: get("/paper/DOI:10.1234/example.7", { fields: /citationStyles/ }), reply: paper(7) };
  const unknown = { name: "unknown", match: get("/paper/DOI:10.9999/none"), reply: { error: "Paper with id DOI:10.9999/none not found" }, status: 404 };
  await withServer([known, unknown], async h => {
    const found = await call(h, "paper_get", { paper_id: "https://doi.org/10.1234/example.7" });
    assert.equal(found.data.id, sha(7));
    assert.match(found.text, /Example paper 7/);
    const none = await call(h, "paper_get", { paper_id: "10.9999/none" });
    assert.equal(none.result.isError, true);
    assert.match(none.text, /no paper with the ID DOI:10\.9999\/none/);
  });
});

test("paper_batch names the IDs that were not found, even when none was", async () => {
  const mixed = { name: "batch", match: post("/paper/batch", b => (b.ids as string[]).length === 3), reply: [paper(1), null, paper(3)] };
  const none = { name: "all unknown", match: post("/paper/batch", b => (b.ids as string[]).length === 1), reply: { error: "No valid paper ids given" }, status: 400 };
  await withServer([mixed, none], async h => {
    const out = await call(h, "paper_batch", { paper_ids: ["10.1234/example.1", "ARXIV:0000.00000", "PMID:3000003", "doi:10.1234/example.1"] });
    assert.deepEqual(h.calls[0].body, { ids: ["DOI:10.1234/example.1", "ARXIV:0000.00000", "PMID:3000003"] }, "a repeated ID is asked for once");
    assert.deepEqual(out.data.papers.map((p: any) => p.id), [sha(1), sha(3)]);
    assert.deepEqual(out.data.not_found, ["ARXIV:0000.00000"]);
    assert.match(out.text, /2 of 3 papers found/);
    const empty = await call(h, "paper_batch", { paper_ids: ["DOI:10.9999/none"] });
    assert.ok(!empty.result.isError);
    assert.deepEqual([empty.data.papers.length, empty.data.not_found], [0, ["DOI:10.9999/none"]]);
  });
});

const edges = [
  { isInfluential: true, intents: ["methodology"], contexts: ["We use the scaffolds of [1]."], contextsWithIntent: [{ context: "We use the scaffolds of [1].", intents: ["methodology"] }], citingPaper: paper(1) },
  { isInfluential: false, intents: ["background"], contexts: ["Prior work [1]."], contextsWithIntent: [{ context: "Prior work [1].", intents: ["background"] }], citingPaper: paper(2) },
  { isInfluential: false, intents: [], contexts: [], contextsWithIntent: [], citingPaper: paper(3) },
];

test("a long citation list stays readable in the text and whole in the view", async () => {
  const passage = "This sentence stands in for a citing passage of ordinary length, the kind a methods section holds when it says which earlier work a step was taken from [1].";
  const many = Array.from({ length: 400 }, (_, i) => ({
    isInfluential: i % 20 === 0, intents: ["methodology"], contexts: [],
    contextsWithIntent: [1, 2, 3].map(k => ({ context: `${passage} (${i}.${k})`, intents: ["methodology"] })),
    citingPaper: paper(100 + i),
  }));
  const header = { name: "header", match: get(`/paper/${sha(9)}`), reply: paper(9, { citationCount: 5000, influentialCitationCount: 300 }) };
  const page = { name: "citations", match: get(`/paper/${sha(9)}/citations`, { limit: "400" }), reply: { offset: 0, next: 400, data: many } };
  const refs = { name: "references", match: get(`/paper/${sha(9)}/references`, { limit: "400" }), reply: { offset: 0, data: many.map(({ citingPaper, ...rest }) => ({ ...rest, citedPaper: citingPaper })) } };
  await withServer([header, page, refs], async h => {
    const all = await call(h, "paper_citations", { paper_id: sha(9), limit: 400 });
    assert.equal(all.data.citations.length, 400, "the view has every citation");
    assert.equal(all.data.citations[399].contexts.length, 3, "with its passages");
    assert.ok(all.text.length < LONGEST_TEXT, `the text is ${all.text.length} characters`);
    assert.match(all.text, /Among these 400: background 0, methodology 400, result 0; influential 20/, "the counts cover all 400");
    const note = all.text.match(/This list is too long to give whole: 1–(\d+) in full, (\d+)–(\d+) in one line each, and (\d+)–400 are not listed here\./);
    assert.ok(note, all.text.slice(0, 600));
    const [inFull, briefFrom, briefTo, leftFrom] = note.slice(1).map(Number);
    assert.ok(inFull >= 30, `${inFull} in full`);
    assert.equal(briefFrom, inFull + 1);
    assert.equal(leftFrom, briefTo + 1);
    assert.match(all.text, /fetch fewer at a time \(limit and offset\), or narrow the list with intent or influential_only\. To group them by subject, use cluster_papers with citations_of\./);
    assert.equal((all.text.match(/^> /gm) ?? []).length, inFull * 3, "passages only for the entries in full");
    assert.match(all.text, new RegExp(`^${briefFrom}\\. .+ — cited [\\d,]+ — intent: methodology — ID: \`0+${100 + briefFrom - 1}\`$`, "m"));
    assert.match(all.text, /^\d+\. .+ — influential; intent: methodology — ID: /m);
    assert.match(all.text, new RegExp(`…and ${400 - briefTo} more, not listed here\\.$`));

    // What a filter keeps is short enough to come whole
    const few = await call(h, "paper_citations", { paper_id: sha(9), limit: 400, influential_only: true });
    assert.equal(few.data.citations.length, 20);
    assert.doesNotMatch(few.text.slice(0, 2000), /too long to give whole/);
    assert.equal((few.text.match(/^> /gm) ?? []).length, 60);

    const cited = await call(h, "paper_references", { paper_id: sha(9), limit: 400 });
    assert.ok(cited.text.length < LONGEST_TEXT);
    assert.match(cited.text, /use cluster_papers with references_of\./);
  });
});

test("long lists from the other tools are cut the same way", async () => {
  const batch = { name: "bulk", match: get("/paper/search/bulk"), reply: { total: 1000, token: null, data: papers(1, 1000) } };
  const byId = { name: "batch", match: post("/paper/batch"), reply: (c: any) => (c.body.ids as string[]).map((id: string) => paper(Number(id))) };
  const similar = { name: "similar", match: rec("GET", `/papers/forpaper/${sha(1)}`), reply: { recommendedPapers: papers(1, 500) } };
  const passages = {
    name: "passages", match: get("/snippet/search"),
    reply: { data: Array.from({ length: 600 }, (_, i) => ({ score: 1 - i / 1000, snippet: { text: `Passage ${i}. ${"word ".repeat(100)}`, snippetKind: "body", section: "Methods" }, paper: { corpusId: String(5000 + i), title: `Paper holding passage ${i}`, authors: ["Ada Example"] } })) },
  };
  const profiles = { name: "authors", match: post("/author/batch"), reply: (c: any) => (c.body.ids as string[]).map((id: string) => author(Number(id), { affiliations: ["University of Examples, Department of Sample Data and Placeholder Studies"], homepage: "https://example.org/people/a-long-address-for-a-home-page" })) };
  await withServer([batch, byId, similar, passages, profiles], async h => {
    const bulk = await call(h, "paper_search_bulk", { query: "preview", limit: 1000 });
    assert.equal(bulk.data.papers.length, 1000);
    assert.ok(bulk.text.length < LONGEST_TEXT, `bulk text is ${bulk.text.length} characters`);
    assert.match(bulk.text, /This list is too long to give whole: 1–\d+ in full, \d+–\d+ in one line each, and \d+–1,000 are not listed here\. All of them are in the view and held for export_papers\. To read more of them in full, ask for fewer at a time with limit and offset\./);

    const second = await call(h, "paper_search_bulk", { query: "preview", limit: 400, offset: 600 });
    assert.match(second.text, /This list is too long to give whole: 601–\d+ in full/, "numbers follow the page");

    const named = await call(h, "paper_batch", { paper_ids: Array.from({ length: 500 }, (_, i) => sha(i + 1)) });
    assert.equal(named.data.papers.length, 500);
    assert.ok(named.text.length < LONGEST_TEXT);
    assert.match(named.text, /To read one in full, pass its ID to paper_get\./);

    const recs = await call(h, "recommendations_for_paper", { paper_id: sha(1), limit: 500 });
    assert.equal(recs.data.papers.length, 500);
    assert.ok(recs.text.length < LONGEST_TEXT);
    assert.match(recs.text, /too long to give whole/);

    const found = await call(h, "snippet_search", { query: "how passages are cut", limit: 600 });
    assert.equal(found.data.count, 600);
    assert.ok(found.text.length < LONGEST_TEXT, `passage text is ${found.text.length} characters`);
    assert.match(found.text, /^\d+\. Paper holding passage \d+ — 1 passage — ID: `CorpusId:\d+`$/m);

    const people = await call(h, "author_batch", { author_ids: Array.from({ length: 1000 }, (_, i) => String(i + 1)) });
    assert.equal(people.data.authors.length, 1000);
    assert.ok(people.text.length < LONGEST_TEXT, `author text is ${people.text.length} characters`);
    assert.match(people.text, /To read one in full, pass its ID to author_get\./);

    // An ordinary page is untouched
    const page = await call(h, "paper_search_bulk", { query: "preview", limit: 50 });
    assert.doesNotMatch(page.text, /too long to give whole/);
    assert.equal((page.text.match(/^### /gm) ?? []).length, 50);
  });
});

test("paper_citations: the paper's counts, intents over the page, and filters on the page", async () => {
  const header = { name: "header", match: get(`/paper/${sha(9)}`), reply: paper(9, { citationCount: 398, influentialCitationCount: 41 }) };
  const page = { name: "citations", match: get(`/paper/${sha(9)}/citations`, { limit: "50", offset: "0", fields: /^contexts,intents,contextsWithIntent,isInfluential,(?!.*tldr)/, publicationDateOrYear: null }), reply: { offset: 0, next: 50, data: edges } };
  const dated = { name: "dated", match: get(`/paper/${sha(9)}/citations`, { publicationDateOrYear: "2021:" }), reply: { offset: 0, data: edges.slice(0, 1) } };
  await withServer([header, page, dated], async h => {
    const all = await call(h, "paper_citations", { paper_id: sha(9) });
    assert.equal(all.data.paper.citation_count, 398);
    assert.deepEqual(all.data.counts, { background: 1, methodology: 1, result: 0, influential: 1, with_context: 2 });
    assert.deepEqual(all.data.page, { total: 398, offset: 0, count: 3, limit: 50, next: 50 });
    assert.equal(all.data.citations.length, 3);
    assert.match(all.text, /Cited 398 times, 41 of them influential\./);
    assert.match(all.text, /> We use the scaffolds of \[1\]\. \*\(methodology\)\*/);

    const kept = await call(h, "paper_citations", { paper_id: sha(9), intent: "background" });
    assert.deepEqual(kept.data.citations.map((c: any) => c.paper.id), [sha(2)]);
    assert.equal(kept.data.fetched, 3);
    assert.match(kept.text, /1 of the 3 fetched are kept/);
    const influential = await call(h, "paper_citations", { paper_id: sha(9), influential_only: true });
    assert.deepEqual(influential.data.citations.map((c: any) => c.paper.id), [sha(1)]);

    const recent = await call(h, "paper_citations", { paper_id: sha(9), publication_date: "2021:" });
    assert.equal(recent.data.page.total, null, "the paper's count does not hold for a date range");
    assert.equal(h.calls.filter(c => c.url.pathname === `/graph/v1/paper/${sha(9)}`).length, 1, "the paper was looked up once");
  });
});

test("paper_references lists a reference outside the corpus by its title", async () => {
  const header = { name: "header", match: get(`/paper/${sha(9)}`), reply: paper(9, { referenceCount: 2 }) };
  const page = { name: "references", match: get(`/paper/${sha(9)}/references`), reply: { offset: 0, citingPaperInfo: {}, data: [
    { isInfluential: true, intents: ["methodology"], contexts: ["As in [2]."], citedPaper: paper(2) },
    { isInfluential: false, intents: [], contexts: [], citedPaper: { paperId: null, title: "A handbook of examples" } },
  ] } };
  await withServer([header, page], async h => {
    const out = await call(h, "paper_references", { paper_id: sha(9) });
    assert.deepEqual(out.data.citations.map((c: any) => [c.paper.id, c.paper.title]), [[sha(2), "Example paper 2"], ["", "A handbook of examples"]]);
    assert.equal(out.data.page.total, 2);
    assert.match(out.text, /References of “Example paper 9”/);
    // Only the paper with an ID can be exported
    const file = await call(h, "export_papers", { format: "csv" });
    assert.equal(file.data.records, 1);
  });
});

test("authors: search, one, several, their papers, and a paper's authors", async () => {
  const routes: Route[] = [
    { name: "search", match: get("/author/search", { query: "Ada Example", limit: "10" }), reply: { total: 2, offset: 0, data: [author(1), author(2)] } },
    { name: "one", match: get("/author/501"), reply: author(1) },
    { name: "several", match: post("/author/batch", b => JSON.stringify(b.ids) === '["501","502","999"]'), reply: [author(1), author(2), null] },
    { name: "all unknown", match: post("/author/batch"), reply: { error: "No valid author ids given" }, status: 400 },
    { name: "papers", match: get("/author/501/papers", { publicationDateOrYear: "2022:", limit: "10", fields: /^(?!.*tldr)/ }), reply: { offset: 0, next: 10, data: papers(1, 10) } },
    { name: "paper authors", match: get(`/paper/${sha(7)}/authors`), reply: { offset: 0, data: [author(1), author(2)] } },
  ];
  await withServer(routes, async h => {
    const found = await call(h, "author_search", { query: "Ada Example" });
    assert.deepEqual(found.data.authors.map((a: any) => a.id), ["501", "502"]);
    assert.equal(found.data.page.total, 2);
    const one = await call(h, "author_get", { author_id: "https://www.semanticscholar.org/author/Ada-Example/501" });
    assert.deepEqual([one.data.id, one.data.h_index, one.data.orcid], ["501", 13, "0000-0000-0000-0001"]);
    const many = await call(h, "author_batch", { author_ids: ["501", "502", "999"] });
    assert.deepEqual([many.data.authors.length, many.data.not_found], [2, ["999"]]);
    const none = await call(h, "author_batch", { author_ids: ["998"] });
    assert.deepEqual([none.data.authors.length, none.data.not_found], [0, ["998"]]);
    const works = await call(h, "author_papers", { author_id: "501", publication_date: "2022:" });
    assert.equal(works.data.author.name, "Ada Example1");
    assert.equal(works.data.papers.length, 10);
    assert.equal(works.data.page.next, 10);
    assert.equal(h.calls.filter(c => c.url.pathname === "/graph/v1/author/501").length, 1, "the profile already shown is not fetched again");
    const authors = await call(h, "paper_authors", { paper_id: sha(7) });
    assert.deepEqual(authors.data.authors.map((a: any) => a.name), ["Ada Example1", "Ada Example2"]);
  });
});

test("recommendations: from one paper and from lists, with the seeds named", async () => {
  const routes: Route[] = [
    { name: "for paper", match: rec("GET", `/papers/forpaper/${sha(1)}`, { from: "all-cs", limit: "5", fields: /^(?!.*tldr)/ }), reply: { recommendedPapers: papers(11, 15) } },
    { name: "from lists", match: rec("POST", "/papers/", { limit: "20" }), reply: { recommendedPapers: papers(21, 23) } },
    { name: "seed titles", match: post("/paper/batch"), reply: (c: any) => (c.body.ids as string[]).map(id => id === sha(3) ? null : { paperId: id, title: `Seed ${Number(id)}`, year: 2020 }) },
  ];
  await withServer(routes, async h => {
    const one = await call(h, "recommendations_for_paper", { paper_id: sha(1), from: "all-cs", limit: 5 });
    assert.deepEqual([one.data.mode, one.data.pool, one.data.papers.length], ["paper", "all-cs", 5]);
    assert.deepEqual(one.data.positive, [{ id: sha(1), title: "Seed 1", year: 2020 }]);

    const lists = await call(h, "recommendations_from_lists", { positive_paper_ids: [sha(1), sha(2)], negative_paper_ids: [sha(3)] });
    const sent = h.calls.find(c => c.url.pathname === "/recommendations/v1/papers/")!;
    assert.deepEqual(sent.body, { positivePaperIds: [sha(1), sha(2)], negativePaperIds: [sha(3)] });
    assert.deepEqual(lists.data.positive.map((s: any) => s.title), ["Seed 1", "Seed 2"]);
    assert.deepEqual(lists.data.negative, [{ id: sha(3), title: null, year: null }]);
    assert.equal(lists.data.papers.length, 3);
    assert.match(lists.text, /Example paper 21/);
  });
});

test("snippet_search asks only for fields the API accepts, and groups passages by paper", async () => {
  const route = get("/snippet/search", {
    query: "attention weights", limit: "5", fields: /^snippet\.[a-zA-Z.]+(,snippet\.[a-zA-Z.]+)*$/, paperIds: `${sha(1)},DOI:10.1234/example.2`, authors: "Ada Example",
    year: "2020-", publicationDateOrYear: "2020:2022", venue: "ACL", fieldsOfStudy: "Computer Science", minCitationCount: "5", insertedBefore: "2025-01-01",
  });
  const reply = { retrievalVersion: "v1", data: [
    { score: 0.9, paper: { corpusId: "11", title: "First", authors: ["A One"] }, snippet: { text: "Attention weights are…", snippetKind: "body", section: "Methods" } },
    { score: 0.5, paper: { corpusId: "11", title: "First", authors: ["A One"] }, snippet: { text: "We find the weights…", snippetKind: "body", section: "Results" } },
    { score: 0.4, paper: { corpusId: "22", title: "Second", authors: [] }, snippet: { text: "In the abstract.", snippetKind: "abstract" } },
  ] };
  await withServer([{ name: "snippets", match: route, reply }], async h => {
    const { data, text } = await call(h, "snippet_search", {
      query: "attention weights", limit: 5, paper_ids: [sha(1), "10.1234/example.2"], authors: "Ada Example", year: "2020-", publication_date: "2020:2022",
      venue: "ACL", fields_of_study: "Computer Science", min_citation_count: 5, inserted_before: "2025-01-01",
    });
    assert.deepEqual([data.count, data.groups.length, data.groups[0].snippets.length], [3, 2, 2]);
    assert.equal(data.groups[0].id, "CorpusId:11");
    assert.match(text, /Attention weights are…/);
  });
});

test("export_papers: the last results, papers by ID from memory, and a long file kept out of the reply", async () => {
  const routes: Route[] = [
    { name: "search", match: get("/paper/search"), reply: { total: 120, offset: 0, next: 100, data: [...papers(1, 99), paper(1), paper(120, { paperId: sha(120), externalIds: { DOI: "10.1234/EXAMPLE.2" } })] } },
    { name: "by id", match: post("/paper/batch"), reply: (c: any) => (c.body.ids as string[]).map(id => (id === "DOI:10.9999/none" ? null : paper(200))) },
  ];
  await withServer(routes, async h => {
    const nothing = await call(h, "export_papers", { format: "ris" });
    assert.equal(nothing.data.records, 0);
    assert.match(nothing.text, /Nothing to export/);

    await call(h, "paper_search", { query: "x", limit: 100 });
    const last = await call(h, "export_papers", { format: "ris" });
    assert.deepEqual([last.data.records, last.data.duplicates_removed], [99, 2], "a repeat by ID and a repeat by DOI are removed");
    assert.ok(last.text.includes("TY  - JOUR"), "99 records are few enough to repeat in the reply");
    assert.match(last.data.filename, /^semantic-scholar-export-\d{4}-\d{2}-\d{2}\.ris$/);

    const some = await call(h, "export_papers", { format: "bibtex", paper_ids: [sha(5), sha(6), "DOI:10.9999/none", "ARXIV:2101.00200"], include_abstracts: false });
    assert.deepEqual(h.calls.at(-1)!.body, { ids: ["DOI:10.9999/none", "ARXIV:2101.00200"] }, "papers already shown are not fetched again");
    assert.deepEqual([some.data.records, some.data.not_found, some.data.abstracts], [3, ["DOI:10.9999/none"], false]);
    assert.ok(!some.data.content.includes("abstract ="));
    assert.match(some.text, /Not known to Semantic Scholar, so not in the file: DOI:10\.9999\/none/);

    const quiet = await call(h, "export_papers", { format: "csv", include_file: false });
    assert.ok(!quiet.text.includes("s2_paper_id"), "the file is left out of the reply when asked");
    assert.ok(quiet.data.content.startsWith("s2_paper_id"), "and is still there for the view");

    const tooMany = await call(h, "export_papers", { format: "ris", paper_ids: Array.from({ length: EXPORT_MAX_PAPERS + 1 }, (_, i) => sha(i)) });
    assert.equal(tooMany.result.isError, true);
  });
});

test("a refusal for going too fast is retried; a lasting one is explained", async () => {
  const flaky = { name: "flaky", match: get(`/paper/${sha(1)}`), reply: paper(1), status: [429, 503, 200] };
  const down = { name: "down", match: get(`/paper/${sha(2)}`), reply: { message: "Too Many Requests" }, status: 429 };
  const bad = { name: "bad", match: get("/paper/search"), reply: { error: "Unrecognized or unsupported fields: [x]" }, status: 400 };
  await withServer([flaky, down, bad], async h => {
    const ok = await call(h, "paper_get", { paper_id: sha(1) });
    assert.equal(ok.data.id, sha(1));
    assert.equal(h.calls.length, 3);
    const refused = await call(h, "paper_get", { paper_id: sha(2) });
    assert.equal(refused.result.isError, true);
    assert.match(refused.text, /refusing requests/);
    assert.equal(h.calls.length, 3 + 4, "one try and three retries");
    const invalid = await call(h, "paper_search", { query: "x" });
    assert.match(invalid.text, /HTTP 400\): Unrecognized or unsupported fields/);
    assert.equal(h.calls.length, 8, "a request that is wrong is not retried");
  });
});

test("wrong input is refused before any request is made", async () => {
  await withServer([], async h => {
    for (const [name, args] of [
      ["paper_search", { query: "  " }],
      ["paper_search", { query: "x", limit: 101 }],
      ["paper_citations", { paper_id: sha(1), intent: "praise" }],
      ["paper_search_bulk", { query: "x", sort: "relevance" }],
      ["recommendations_from_lists", { positive_paper_ids: [] }],
      ["export_papers", { format: "endnote" }],
    ] as const) {
      const { result } = await call(h, name, args as Record<string, unknown>);
      assert.equal(result.isError, true, `${name} ${JSON.stringify(args)}`);
    }
    assert.equal(h.calls.length, 0);
  });
});

// ---------- check_references ----------

const SCAFFOLDS = paper(1, {
  title: "Structural Scaffolds for Citation Intent Classification in Scientific Publications", year: 2019,
  authors: [{ authorId: "1", name: "Arman Cohan" }, { authorId: "2", name: "Waleed Ammar" }],
});
const ATTENTION = paper(2, { title: "Attention is All you Need", year: 2017, authors: [{ authorId: "3", name: "Ashish Vaswani" }], citationCount: 200000 });
const APA = "Cohan, A., Ammar, W., van Zuylen, M., & Cady, F. (2019). Structural scaffolds for citation intent classification in scientific publications. In Proceedings of NAACL-HLT (pp. 3586–3596).";
const VANCOUVER = "Vaswani A, Shazeer N, Parmar N, et al. Attention is all you need. Adv Neural Inf Process Syst. 2017;30:5998-6008.";
const INVENTED = "Henderson, T., & Okafor, L. (2021). Transformer-based detection of fabricated citations in systematic reviews. Journal of Scholarly Verification, 14(2), 233–251.";

test("check_references looks every identifier up in one request and compares titles", async () => {
  const routes: Route[] = [
    { name: "ids", match: post("/paper/batch"), reply: (c: any) => (c.body.ids as string[]).map(id => ({ "DOI:10.18653/v1/N19-1361": SCAFFOLDS, "ARXIV:1706.03762": ATTENTION } as Record<string, unknown>)[id] ?? null) },
    { name: "title", match: get("/paper/search/match", { query: "Attention is all you need" }), reply: { data: [ATTENTION] } },
  ];
  await withServer(routes, async h => {
    const { data, text } = await call(h, "check_references", { references: [
      "10.18653/v1/N19-1361",
      `${APA} https://doi.org/10.18653/v1/N19-1361`,
      `${VANCOUVER} doi:10.18653/v1/N19-1361`,
      "arXiv:1706.03762v5",
      "10.9999/no-such-doi",
      `${VANCOUVER} doi:10.9999/mistyped`,
    ] });
    assert.deepEqual(h.calls[0].body, { ids: ["DOI:10.18653/v1/N19-1361", "ARXIV:1706.03762", "DOI:10.9999/no-such-doi", "DOI:10.9999/mistyped"] });
    assert.deepEqual(data.results.map((r: any) => [r.index, r.status, r.method]), [
      [1, "matched", "doi"], [2, "matched", "doi"], [3, "possible", "doi"], [4, "matched", "arxiv"], [5, "not_found", null], [6, "likely", "title_match"],
    ]);
    assert.match(data.results[2].notes[0], /title does not match the citation/);
    assert.deepEqual(data.results[4].notes, ["The DOI 10.9999/no-such-doi is not in Semantic Scholar."]);
    assert.match(data.results[5].notes[0], /DOI 10\.9999\/mistyped is not in Semantic Scholar/);
    assert.equal(data.results[5].paper.id, sha(2));
    assert.deepEqual(data.summary, { total: 6, matched: 3, likely: 1, possible: 1, not_found: 1, unchecked: 0, errors: 0 });
    assert.equal(h.calls.length, 2, "one request for the identifiers, one for the citation whose DOI is unknown");
    assert.match(text, /6 references checked against Semantic Scholar\n3 found, 1 likely, 1 possible, 1 not found\./);
    assert.match(text, /3\. \*\*Possible match, check it\*\*/);

    // The papers found are held for export
    const file = await call(h, "export_papers", { format: "ris", include_file: false });
    assert.equal(file.data.records, 2);
  });
});

test("check_references matches a citation by title, then by title and author, and gives up on an invented one", async () => {
  const deep = paper(3, { title: "Deep learning", year: 2015, authors: [{ authorId: "5", name: "Yann LeCun" }], citationCount: 60000 });
  const other = paper(4, { title: "Deep Learning", year: 2026, authors: [{ authorId: "6", name: "Someone Else" }], citationCount: 0 });
  const routes: Route[] = [
    { name: "match scaffolds", match: get("/paper/search/match", { query: /^Structural scaffolds/ }), reply: { data: [SCAFFOLDS] } },
    { name: "match deep", match: get("/paper/search/match", { query: "Deep learning" }), reply: { data: [other] } },
    { name: "search deep", match: get("/paper/search", { query: "Deep learning LeCun", limit: "5" }), reply: { total: 2, offset: 0, data: [other, deep] } },
    { name: "match none", match: get("/paper/search/match"), reply: { error: "Title match not found" }, status: 404 },
    { name: "search none", match: get("/paper/search"), reply: { total: 0, offset: 0, data: [] } },
  ];
  await withServer(routes, async h => {
    const { data, text } = await call(h, "check_references", { first_index: 21, references: [
      APA,
      "LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521(7553):436-444.",
      INVENTED,
      "Smith 2019",
    ] });
    assert.deepEqual(data.results.map((r: any) => [r.index, r.status, r.method, r.paper?.id ?? null]), [
      [21, "likely", "title_match", sha(1)],
      [22, "possible", "search", sha(3)],
      [23, "not_found", null, null],
      [24, "not_found", null, null],
    ]);
    assert.match(data.results[1].notes.join(" "), /very short/, "the right Deep learning is found, and a two-word title is still flagged");
    assert.deepEqual(data.results[3].notes, ["No title could be made out in this reference."]);
    // 1 for the first; match + search for the second; match + search + a second title guess for the invented one; none for "Smith 2019"
    assert.equal(h.calls.length, 1 + 2 + 3);
    assert.ok(h.calls.every(c => c.url.pathname !== "/graph/v1/paper/batch"), "no identifiers, so no batch request");
    assert.match(text, /Not found means nothing close enough is in Semantic Scholar/);
    assert.match(text, /21\. \*\*Likely match\*\* \(title match 100%\)/);
  });
});

test("check_references does not offer a namesake of a short title as a match", async () => {
  const namesake = paper(4, { title: "Deep Learning", year: 2026, authors: [{ authorId: "6", name: "Someone Else" }], citationCount: 0 });
  const routes: Route[] = [
    { name: "match", match: get("/paper/search/match", { query: "Deep learning" }), reply: { data: [namesake] } },
    { name: "search", match: get("/paper/search", { query: "Deep learning LeCun" }), reply: { total: 0, offset: 0, data: [] } },
  ];
  await withServer(routes, async h => {
    const { data } = await call(h, "check_references", { references: ["LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521(7553):436-444."] });
    assert.deepEqual([data.results[0].status, data.results[0].paper], ["not_found", null]);
    assert.match(data.results[0].notes[0], /short title, but its authors and year differ/);
  });
});

test("check_references stops starting look-ups when its time is up, and says what is left", async () => {
  const { referenceCheck } = await import("../../server/tools/references.js");
  const routes: Route[] = [{ name: "ids", match: post("/paper/batch"), reply: [SCAFFOLDS] }];
  await withServer(routes, async h => {
    referenceCheck.budgetMs = -1;
    const { data, text, result } = await call(h, "check_references", { references: [APA, "10.18653/v1/N19-1361", VANCOUVER] });
    assert.ok(!result.isError);
    assert.deepEqual(data.results.map((r: any) => r.status), ["unchecked", "matched", "unchecked"], "identifiers are still looked up");
    assert.equal(data.summary.unchecked, 2);
    assert.match(text, /1 found, 0 likely, 0 possible, 0 not found, 2 not checked yet\./);
    assert.match(text, /Call check_references again with references 1–3 \(first_index=1\)/);
    assert.equal(h.calls.length, 1);
  });
});

test("check_references reports the cause when nothing could be checked, and one failure among successes as a row", async () => {
  const down: Route[] = [{ name: "down", match: get("/paper/search/match"), reply: { message: "Too Many Requests" }, status: 429 }];
  await withServer(down, async h => {
    const { result, text } = await call(h, "check_references", { references: [APA, VANCOUVER] });
    assert.equal(result.isError, true);
    assert.match(text, /refusing requests/);
  });
  const partly: Route[] = [
    { name: "ok", match: get("/paper/search/match", { query: /^Structural/ }), reply: { data: [SCAFFOLDS] } },
    { name: "bad", match: get("/paper/search/match"), reply: { error: "boom" }, status: 400 },
  ];
  await withServer(partly, async h => {
    const { data } = await call(h, "check_references", { references: [APA, VANCOUVER] });
    assert.deepEqual(data.results.map((r: any) => r.status), ["likely", "error"]);
    assert.match(data.results[1].notes[0], /HTTP 400/);
    assert.equal(data.summary.errors, 1);
  });
});

test("check_references takes at most 50 references", async () => {
  await withServer([], async h => {
    const { result } = await call(h, "check_references", { references: Array.from({ length: 51 }, (_, i) => `10.1234/example.${i}`) });
    assert.equal(result.isError, true);
    assert.equal(h.calls.length, 0);
  });
});

// ---------- cluster_papers ----------

/** An embedding in one of three clouds: cloud c points along axis c of eight, with a small wobble. */
const vectorIn = (cloud: number, n: number): number[] => Array.from({ length: 8 }, (_, d) => (d === cloud ? 1 : 0) + 0.08 * Math.sin((n * 8 + d) * 12.9898));
/** Papers 1 to `count`, dealt into three clouds in turn; the title says which. */
const embedded = (count: number, from = 1) =>
  Array.from({ length: count }, (_, i) => {
    const n = from + i;
    const cloud = n % 3;
    return paper(n, { title: `${["Coral reef bleaching", "Protein folding prediction", "Medieval trade routes"][cloud]} study ${n}`, embedding: { model: "specter_v2", vector: vectorIn(cloud, n) } });
  });
const vectorsOnly = (ids: string[], known: ReturnType<typeof embedded>) =>
  ids.map(id => {
    const found = known.find(p => p.paperId === id);
    return found ? { paperId: id, embedding: found.embedding } : null;
  });

test("cluster_papers groups the top results of a search, and regroups them without asking again", async () => {
  const found = embedded(30);
  const routes: Route[] = [
    { name: "search with embeddings", match: get("/paper/search", { query: "mixed bag", year: "2020-", fields: /embedding\.specter_v2/, limit: "30", offset: "0" }), reply: { total: 480, offset: 0, next: 30, data: found } },
  ];
  await withServer(routes, async h => {
    const { text, data } = await call(h, "cluster_papers", { query: "mixed bag", year: "2020-", limit: 30 });
    assert.equal(h.calls.length, 1, "the search brings the embeddings, so nothing else is asked for");
    assert.deepEqual(data.source, { kind: "search", label: "Search: “mixed bag” · Year: 2020-" });
    assert.equal(data.placed, 30);
    assert.equal(data.considered, 30);
    assert.equal(data.left_out, 450);
    assert.equal(data.groups.length, 3);
    assert.equal(data.groups_asked, null);
    assert.deepEqual(data.groups.map((g: any) => g.size), [10, 10, 10]);
    for (const g of data.groups) {
      const kinds = new Set(g.papers.map((m: any) => m.paper.title.replace(/ study \d+$/, "")));
      assert.equal(kinds.size, 1, `group ${g.number} holds one kind of paper`);
      assert.ok(g.terms.length > 0 && g.terms.length <= 4);
      assert.ok(g.papers.every((m: any, i: number) => i === 0 || m.centrality <= g.papers[i - 1].centrality), "the most typical paper first");
      assert.deepEqual(g.fields, [{ name: "Computer Science", count: 10 }]);
      assert.ok(g.year_from <= g.year_median && g.year_median <= g.year_to);
    }
    const coral = data.groups.find((g: any) => g.papers[0].paper.title.startsWith("Coral"));
    assert.ok(coral.terms.some((t: string) => /coral|reef|bleaching/.test(t)), `terms: ${coral.terms}`);
    assert.ok(data.separation > 0.5 && data.map_kept > 0.5);
    assert.equal(data.seed, null);
    assert.match(text, /30 papers in 3 groups, by SPECTER2 embeddings\. The number of groups was chosen here/);
    assert.match(text, /Only the first 30 were taken; 450 more match the search/);
    assert.match(text, /### Group 1: 10 papers · title words: /);
    assert.match(text, /Most typical:\n- .+ study \d+ \(20\d\d\) — Ada Example\d+, Ben Sample — cited \d+ — ID: `0{38}\d\d`/);
    assert.match(text, /…and 5 more \(pass detail_group=1 to list them all\)/);

    // The view asks again with the papers' IDs: everything is already held
    const ids = data.groups.flatMap((g: any) => g.papers.map((m: any) => m.paper.id));
    const again = await call(h, "cluster_papers", { paper_ids: ids, groups: 2, label: data.source.label, detail_group: 2 });
    assert.equal(h.calls.length, 1, "regrouping the same papers makes no request");
    assert.equal(again.data.groups.length, 2);
    assert.equal(again.data.groups_asked, 2);
    assert.deepEqual(again.data.groups.map((g: any) => g.size), [20, 10]);
    assert.deepEqual(again.data.source, { kind: "ids", label: "Search: “mixed bag” · Year: 2020-" });
    assert.match(again.text, /The number of groups was asked for\./);
    assert.match(again.text, /### Group 2: 10 papers[^\n]*\n[^\n]*\nEvery paper, the most typical first:\n(- .+\n){9}- /);

    // The papers grouped are the ones "export those" now means
    const exported = await call(h, "export_papers", { format: "csv", include_file: false });
    assert.equal(exported.data.records, 30);
  });
});

test("cluster_papers pages through a search a hundred at a time", async () => {
  const all = embedded(130);
  const routes: Route[] = [
    { name: "first page", match: get("/paper/search", { query: "long", limit: "100", offset: "0" }), reply: { total: 130, offset: 0, next: 100, data: all.slice(0, 100) } },
    { name: "second page", match: get("/paper/search", { query: "long", limit: "50", offset: "100" }), reply: { total: 130, offset: 100, data: all.slice(100) } },
  ];
  await withServer(routes, async h => {
    const { data } = await call(h, "cluster_papers", { query: "long", limit: 150 });
    assert.equal(h.calls.length, 2);
    assert.equal(data.placed, 130);
    assert.equal(data.left_out, 0);
    assert.equal(data.groups.length, 3);
  });
});

test("cluster_papers groups the most recent results, fetching only their embeddings", async () => {
  const found = embedded(20);
  const plain = found.map(({ embedding: _embedding, ...rest }) => rest);
  const routes: Route[] = [
    { name: "search", match: get("/paper/search", { query: "earlier", fields: /^(?!.*embedding)/ }), reply: { total: 20, offset: 0, data: plain } },
    {
      name: "embeddings", match: post("/paper/batch", body => (body.ids as string[]).length === 20),
      // Two papers have no embedding, and one is not answered for at all
      reply: (c: any) => vectorsOnly(c.body.ids, found).map((v, i) => (i === 4 ? { paperId: v!.paperId, embedding: null } : i === 9 ? { paperId: v!.paperId } : i === 14 ? null : v)),
    },
  ];
  await withServer(routes, async h => {
    await call(h, "paper_search", { query: "earlier", limit: 20 });
    const { text, data } = await call(h, "cluster_papers", { label: "Papers from the earlier search" });
    const batch = h.calls[1];
    assert.equal(batch.url.searchParams.get("fields"), "paperId,embedding.specter_v2", "only the embeddings are asked for");
    assert.deepEqual(data.source, { kind: "last_results", label: "Papers from the earlier search" });
    assert.equal(data.considered, 20);
    assert.equal(data.placed, 17);
    assert.deepEqual(data.without_embedding.map((p: any) => p.id), [sha(5), sha(10), sha(15)]);
    assert.equal(data.groups.reduce((sum: number, g: any) => sum + g.size, 0), 17);
    assert.match(text, /3 papers have no embedding and are not placed: “Medieval trade routes study 5”, “Protein folding prediction study 10”, “Coral reef bleaching study 15”/);

    // A second look asks for nothing: what Semantic Scholar lacks is remembered too
    await call(h, "cluster_papers", { groups: 3 });
    assert.equal(h.calls.length, 2);
  });
});

test("cluster_papers takes the first of a long list of recent results and says how many it left", async () => {
  const found = embedded(40);
  const routes: Route[] = [
    { name: "search", match: get("/paper/search", { query: "many" }), reply: { total: 40, offset: 0, data: found } },
    { name: "embeddings", match: post("/paper/batch"), reply: (c: any) => vectorsOnly(c.body.ids, found) },
  ];
  await withServer(routes, async h => {
    await call(h, "paper_search", { query: "many", limit: 40 });
    const { text, data } = await call(h, "cluster_papers", { limit: 12 });
    assert.equal((h.calls[1].body!.ids as string[]).length, 12);
    assert.equal(data.considered, 12);
    assert.equal(data.left_out, 28);
    assert.match(text, /Only the first 12 were taken; 28 more are held\. Pass limit/);
  });
});

test("cluster_papers lists a very large group only as far as is readable", async () => {
  // Titles of about 300 characters: 150 of them in a line each run past what a reply should hold
  const found: Record<string, unknown>[] = embedded(450).map(p => ({ ...p, title: `${p.title}: ${"a long subtitle that goes on ".repeat(10)}` }));
  const ids = found.map(p => p.paperId as string);
  const routes: Route[] = [
    { name: "papers and embeddings", match: post("/paper/batch"), reply: (c: any) => (c.url.searchParams.get("fields").startsWith("paperId,embedding") ? vectorsOnly(c.body.ids, found) : c.body.ids.map((id: string) => found.find(p => p.paperId === id) ?? null)) },
  ];
  await withServer(routes, async h => {
    const { text, data } = await call(h, "cluster_papers", { paper_ids: ids, groups: 3, detail_group: 1 });
    assert.deepEqual(data.groups.map((g: any) => g.size), [150, 150, 150]);
    assert.equal(data.groups[0].papers.length, 150, "the view has the whole group");
    const listed = text.match(/The (\d+) most typical papers, the most typical first:/);
    assert.ok(listed, text.slice(0, 1500));
    assert.ok(Number(listed[1]) > 100 && Number(listed[1]) < 150, `${listed[1]} listed`);
    assert.match(text, new RegExp(`…and ${150 - Number(listed[1])} more, not listed here because the list is long\\. All of them are in the view; ask for more groups to split this one\\.`));
    assert.ok(text.length < LONGEST_TEXT + 6000, `the text is ${text.length} characters`);
  });
});

test("cluster_papers compares the papers with a seed paper", async () => {
  const found = embedded(24);
  const seedVector = vectorIn(1, 999);
  const routes: Route[] = [
    { name: "papers", match: post("/paper/batch", body => !String((body as any).fields).includes("embedding")), reply: (c: any) => (c.url.searchParams.get("fields").startsWith("paperId,embedding") ? vectorsOnly(c.body.ids, found) : c.body.ids.map((id: string) => found.find(p => p.paperId === id) ?? null)) },
    { name: "seed", match: get("/paper/DOI:10.5555/seed", { fields: /embedding\.specter_v2/ }), reply: { paperId: sha(999), title: "The seed paper", year: 2019, url: "https://www.semanticscholar.org/paper/seed", embedding: { model: "specter_v2", vector: seedVector } } },
    { name: "unknown seed", match: get("/paper/DOI:10.5555/nowhere"), reply: { error: "Paper not found" }, status: 404 },
    { name: "seed without embedding", match: get(`/paper/${sha(998)}`), reply: { paperId: sha(998), title: "A paper with no vector", year: 2001, embedding: null } },
  ];
  await withServer(routes, async h => {
    const ids = found.map(p => p.paperId as string);
    const { text, data } = await call(h, "cluster_papers", { paper_ids: [...ids, "DOI:10.9999/unknown"], seed_paper_id: "https://doi.org/10.5555/seed" });
    assert.equal(data.source.kind, "ids");
    assert.equal(data.source.label, "24 papers named by ID");
    assert.deepEqual(data.not_found, ["DOI:10.9999/unknown"]);
    assert.equal(data.groups.length, 3);
    const protein = data.groups.find((g: any) => g.papers[0].paper.title.startsWith("Protein"));
    assert.deepEqual({ ...data.seed, x: 0, y: 0 }, { id: sha(999), title: "The seed paper", year: 2019, url: "https://www.semanticscholar.org/paper/seed", x: 0, y: 0, nearest_group: protein.number, in_set: false });
    assert.ok(Math.abs(data.seed.x - protein.x) < 0.2 && Math.abs(data.seed.y - protein.y) < 0.2, "the seed lands in its group on the map");
    for (const g of data.groups) {
      assert.ok(g === protein ? g.seed_similarity > 0.95 : g.seed_similarity < 0.3, `group ${g.number}: ${g.seed_similarity}`);
      assert.ok(g.papers.every((m: any) => typeof m.seed_similarity === "number"));
    }
    assert.match(text, /Compared with “The seed paper” \(2019\): it falls nearest group \d\. Likeness is the cosine/);
    assert.match(text, /mean likeness to the seed 0\.\d\d/);
    assert.match(text, /Not known to Semantic Scholar: DOI:10\.9999\/unknown/);

    // A seed among the papers is found without asking
    const before = h.calls.length;
    const inside = await call(h, "cluster_papers", { paper_ids: ids, seed_paper_id: ids[0] });
    assert.equal(h.calls.length, before);
    assert.equal(inside.data.seed.in_set, true);
    assert.equal(inside.data.seed.title, found[0].title);

    // A seed that cannot be used is said, and the grouping still comes back
    const unknown = await call(h, "cluster_papers", { paper_ids: ids, seed_paper_id: "10.5555/nowhere" });
    assert.equal(unknown.data.seed, null);
    assert.match(unknown.data.seed_problem, /does not know the paper 10\.5555\/nowhere/);
    assert.equal(unknown.data.groups.length, 3);
    assert.ok(unknown.data.groups[0].papers.every((m: any) => m.seed_similarity === null));
    const bare = await call(h, "cluster_papers", { paper_ids: ids, seed_paper_id: sha(998) });
    assert.match(bare.data.seed_problem, /has no embedding for “A paper with no vector”/);
    assert.match(bare.text, /has no embedding for “A paper with no vector”/);
  });
});

test("cluster_papers says so when there is too little to group", async () => {
  const found = embedded(5);
  const routes: Route[] = [
    { name: "papers", match: post("/paper/batch"), reply: (c: any) => (c.url.searchParams.get("fields").startsWith("paperId,embedding") ? c.body.ids.map((id: string) => ({ paperId: id, embedding: id === sha(3) ? null : found.find(p => p.paperId === id)!.embedding })) : c.body.ids.map((id: string) => found.find(p => p.paperId === id) ?? null)) },
    { name: "empty search", match: get("/paper/search", { query: "nothing here" }), reply: { total: 0, offset: 0, data: [] } },
  ];
  await withServer(routes, async h => {
    // Nothing has been shown yet
    const none = await call(h, "cluster_papers", {});
    assert.equal(h.calls.length, 0);
    assert.equal(none.data.source.kind, "none");
    assert.deepEqual(none.data.groups, []);
    assert.match(none.text, /There are no papers to group\. Pass query, paper_ids, citations_of or references_of/);

    const empty = await call(h, "cluster_papers", { query: "nothing here" });
    assert.match(empty.text, /The search “nothing here” found no papers\./);
    assert.equal(empty.data.considered, 0);

    const few = await call(h, "cluster_papers", { paper_ids: found.map(p => p.paperId), groups: 3 });
    assert.equal(few.data.groups.length, 1);
    assert.equal(few.data.groups[0].size, 4);
    assert.deepEqual(few.data.groups[0].terms, []);
    assert.equal(few.data.without_embedding.length, 1);
    assert.match(few.text, /4 papers: too few to divide \(at least 8 with an embedding are needed\)/);

    const bad = await h.client.callTool({ name: "cluster_papers", arguments: { groups: 40 } });
    assert.equal(bad.isError, true, "the number of groups is checked");
  });
});

test("cluster_papers groups the papers that cite a paper, without their citing passages", async () => {
  const found = embedded(24);
  const plain = found.map(({ embedding: _embedding, ...rest }) => rest);
  const routes: Route[] = [
    { name: "the cited paper", match: get("/paper/DOI:10.1234/cited", { fields: /citationCount/ }), reply: paper(500, { title: "The cited paper", year: 2018, citationCount: 300, referenceCount: 26 }) },
    {
      name: "citations", match: get("/paper/DOI:10.1234/cited/citations", { fields: /^(?!.*(contexts|intents|embedding))/, limit: "24", offset: "0" }),
      reply: { offset: 0, next: 24, data: plain.map(p => ({ citingPaper: p })) },
    },
    {
      name: "references", match: get("/paper/DOI:10.1234/cited/references", { limit: "200" }),
      // One reference is not in the corpus, and one is listed twice
      reply: { offset: 0, data: [...plain.slice(0, 12).map(p => ({ citedPaper: p })), { citedPaper: { paperId: null, title: "A book outside the corpus" } }, { citedPaper: plain[0] }] },
    },
    { name: "embeddings", match: post("/paper/batch"), reply: (c: any) => vectorsOnly(c.body.ids, found) },
  ];
  await withServer(routes, async h => {
    const { text, data } = await call(h, "cluster_papers", { citations_of: "10.1234/cited", limit: 24 });
    assert.deepEqual(data.source, { kind: "citations", label: "Papers citing “The cited paper” (2018)" });
    assert.equal(data.placed, 24);
    assert.equal(data.left_out, 276);
    assert.equal(data.groups.length, 3);
    assert.match(text, /## Papers grouped by similarity: Papers citing “The cited paper” \(2018\)/);
    assert.match(text, /Only the first 24 were taken; 276 more cite the paper \(these are the newest\)/);

    const refs = await call(h, "cluster_papers", { references_of: "10.1234/cited" });
    assert.deepEqual(refs.data.source, { kind: "references", label: "Papers cited by “The cited paper” (2018)" });
    assert.equal(refs.data.considered, 12, "a reference without an ID, and a repeat, are left out");
    assert.equal(refs.data.left_out, 0);
    assert.equal(h.calls.filter(c => c.url.pathname.endsWith("/batch")).length, 1, "the embeddings fetched for the citations serve the references too");
    assert.equal(h.calls.filter(c => c.url.pathname === "/graph/v1/paper/DOI:10.1234/cited").length, 1, "the cited paper is looked up once");
  });
});

// ---------- Datasets ----------

/** Runs with the API key set to this, or with none, and puts back what was there. */
async function withKey(key: string | undefined, run: () => Promise<void>): Promise<void> {
  const before = { a: process.env.SEMANTICSCHOLAR_API_KEY, b: process.env.S2_API_KEY };
  delete process.env.SEMANTICSCHOLAR_API_KEY;
  delete process.env.S2_API_KEY;
  if (key) process.env.SEMANTICSCHOLAR_API_KEY = key;
  try {
    await run();
  } finally {
    if (before.a === undefined) delete process.env.SEMANTICSCHOLAR_API_KEY; else process.env.SEMANTICSCHOLAR_API_KEY = before.a;
    if (before.b === undefined) delete process.env.S2_API_KEY; else process.env.S2_API_KEY = before.b;
  }
}

// Given out of order, as nothing promises the order
const RELEASES = ["2026-12-01", "2026-11-17", "2026-12-08", "2026-11-24"];
const releaseList: Route = { name: "releases", match: ds("/release/"), reply: RELEASES };
const releaseOf = (id: string, names: string[]): Route => ({
  name: `release ${id}`, match: ds(`/release/${id}`),
  reply: { release_id: id, README: "Terms of use.\n", datasets: names.map(name => ({ name, description: `Records of ${name}.\n30 files.`, README: `About ${name}.` })) },
});

test("dataset_list shows a release's datasets and the releases, asking for the list of releases once", async () => {
  await withServer([releaseList, releaseOf("2026-12-08", ["papers", "tldrs"]), releaseOf("2026-12-01", ["papers"])], async h => {
    const latest = await call(h, "dataset_list", {});
    assert.equal(latest.data.release, "2026-12-08");
    assert.equal(latest.data.latest, "2026-12-08");
    assert.deepEqual(latest.data.releases, ["2026-12-08", "2026-12-01", "2026-11-24", "2026-11-17"], "the newest first");
    assert.deepEqual(latest.data.datasets, [
      { name: "papers", description: "Records of papers. 30 files.", readme: "About papers." },
      { name: "tldrs", description: "Records of tldrs. 30 files.", readme: "About tldrs." },
    ]);
    assert.equal(latest.data.readme, "Terms of use.");
    assert.match(latest.text, /^## Semantic Scholar datasets: release 2026-12-08 \(the latest\)\n4 releases, from 2026-11-17 to 2026-12-08\./);
    assert.match(latest.text, /^- \*\*tldrs\*\*: Records of tldrs\. 30 files\.$/m);
    assert.equal(h.calls.length, 2);

    const older = await call(h, "dataset_list", { release: "2026-12-01" });
    assert.equal(older.data.release, "2026-12-01");
    assert.equal(older.data.latest, "2026-12-08");
    assert.match(older.text, /release 2026-12-01 \(the latest is 2026-12-08\)/);
    assert.equal(h.calls.length, 3, "the list of releases was not asked for again");

    const between = await call(h, "dataset_list", { release: "2026-12-05" });
    assert.equal(between.result.isError, true);
    assert.equal(between.text, "There is no release dated 2026-12-05. The releases on either side are 2026-12-01 and 2026-12-08. dataset_list shows every release.");
    const wordy = await call(h, "dataset_list", { release: "next tuesday" });
    assert.match(wordy.text, /A release is named by its date, as YYYY-MM-DD, or "latest"\. "next tuesday" is neither\./);
    assert.equal(h.calls.length, 3, "a date that is not a release is not sent");
  });
});

test("dataset_files gives the files with their sizes, keeps the links out of the text unless asked, and sends the key only to Semantic Scholar", async () => {
  const files = ["a", "b", "c"].map(part => fileLink(`staging/2026-12-08/tldrs/part-${part}.gz`));
  const routes: Route[] = [
    releaseList,
    { name: "files", match: ds("/release/2026-12-08/dataset/tldrs"), reply: { name: "tldrs", description: "Summaries.\n58M records.", README: "The fields of a record.", files } },
    fileSizes(path => (path.endsWith("part-a.gz") ? 228_000_000 : 221_000_000)),
  ];
  await withKey("test-key", () => withServer(routes, async h => {
    const { text, data } = await call(h, "dataset_files", { dataset: " TLDRs " });
    assert.equal(data.release, "2026-12-08", "latest is turned into its date");
    assert.equal(data.dataset, "tldrs");
    assert.equal(data.description, "Summaries. 58M records.");
    assert.deepEqual(data.files.map((f: any) => [f.name, f.bytes]), [["part-a.gz", 228_000_000], ["part-b.gz", 221_000_000], ["part-c.gz", 221_000_000]]);
    assert.equal(data.files[0].url, files[0]);
    assert.equal(data.total_bytes, 670_000_000);
    assert.equal(data.expires_at, "2026-12-19T20:08:37.000Z");
    assert.match(text, /^## Dataset "tldrs", release 2026-12-08\nSummaries\. 58M records\.\n3 files, 670 MB in all, to download\.\nThe download links work until 2026-12-19 20:08 UTC\./);
    assert.match(text, /### Documentation \(Semantic Scholar's\)\nThe fields of a record\./);
    assert.match(text, /^1\. part-a\.gz — 228 MB\n2\. part-b\.gz — 221 MB\n3\. part-c\.gz — 221 MB$/m);
    assert.doesNotMatch(text, /AWSAccessKeyId|Signature|amazonaws/, "no link is in the text");
    assert.match(text, /Pass include_links=true to have them in this reply\./);

    // The key goes to Semantic Scholar, and never to the host the files are on
    const toApi = h.calls.filter(c => c.url.hostname === "api.semanticscholar.org");
    const toFiles = h.calls.filter(c => c.url.hostname === FILE_HOST);
    assert.equal(toApi.length, 2);
    assert.ok(toApi.every(c => c.headers["x-api-key"] === "test-key"));
    assert.equal(toFiles.length, 3);
    assert.ok(toFiles.every(c => c.headers["x-api-key"] === undefined && c.headers.Range === "bytes=0-0" && c.method === "GET"));

    const linked = await call(h, "dataset_files", { dataset: "tldrs", include_links: true });
    for (const url of files) assert.ok(linked.text.includes(`\n   ${url}`), "each link is under its file");
    assert.doesNotMatch(linked.text, /include_links=true/);
  }));
});

test("dataset_files says what is wrong: no key, a refused key, an unknown dataset, sizes that cannot be read", async () => {
  const refused: Route = { name: "refused", match: ds("/release/2026-12-08/dataset/tldrs"), status: 401, reply: { error: "A valid API key is required" } };
  await withKey(undefined, () => withServer([releaseList, refused], async h => {
    const none = await call(h, "dataset_files", { dataset: "tldrs" });
    assert.equal(none.result.isError, true);
    assert.match(none.text, /^Download links need a Semantic Scholar API key, and none is set\. Keys are free .*set SEMANTICSCHOLAR_API_KEY.*dataset_list works without a key\.$/);
  }));
  await withKey("wrong", () => withServer([releaseList, refused], async h => {
    const bad = await call(h, "dataset_files", { dataset: "tldrs" });
    assert.match(bad.text, /^Semantic Scholar refused the API key \(HTTP 401\)\. Download links need a working key: check SEMANTICSCHOLAR_API_KEY\.$/);
  }));

  const unknown: Route = { name: "unknown", match: ds("/release/2026-12-08/dataset/nonesuch"), status: 404, reply: { error: "No dataset named nonesuch in release 2026-12-08" } };
  await withKey("test-key", () => withServer([releaseList, unknown, releaseOf("2026-12-08", ["papers", "tldrs"])], async h => {
    const missing = await call(h, "dataset_files", { dataset: "nonesuch" });
    assert.equal(missing.result.isError, true);
    assert.equal(missing.text, "No dataset named nonesuch in release 2026-12-08. Its datasets are: papers, tldrs.");
    const odd = await call(h, "dataset_files", { dataset: "../release" });
    assert.match(odd.text, /^"\.\.\/release" is not a dataset name\./);
    assert.equal(h.calls.length, 3, "a name that could not be one is not sent");
  }));

  // One file's size cannot be read: the rest are given, and no total is claimed
  const files = ["a", "b"].map(part => fileLink(`staging/2026-12-08/papers/part-${part}.gz`));
  const routes: Route[] = [
    releaseList,
    { name: "files", match: ds("/release/2026-12-08/dataset/papers"), reply: { name: "papers", description: "Papers.", README: "", files } },
    { name: "refused size", match: c => c.url.hostname === FILE_HOST && c.url.pathname.endsWith("part-b.gz"), status: 403, reply: "denied" },
    fileSizes(() => 1_500_000_000),
  ];
  await withKey("test-key", () => withServer(routes, async h => {
    const { text, data } = await call(h, "dataset_files", { dataset: "papers" });
    assert.deepEqual(data.files.map((f: any) => f.bytes), [1_500_000_000, null]);
    assert.equal(data.total_bytes, null);
    assert.equal(data.readme, null);
    assert.match(text, /2 files; the 1 whose size could be read come to 1\.5 GB, to download\./);
    assert.match(text, /^1\. part-a\.gz — 1\.5 GB\n2\. part-b\.gz$/m);
  }));
});

test("dataset_updates gives the steps between two releases in the order to apply them", async () => {
  const step = (from: string, to: string, updates: number, deletes: number) => ({
    from_release: from, to_release: to,
    update_files: Array.from({ length: updates }, (_, i) => fileLink(`updates/${from}-to-${to}/tldrs/u${i}.gz`)),
    delete_files: Array.from({ length: deletes }, (_, i) => fileLink(`deletes/${from}-to-${to}/tldrs/d${i}.gz`)),
  });
  const diffs = { dataset: "tldrs", start_release: "2026-11-24", end_release: "2026-12-08", diffs: [step("2026-11-24", "2026-12-01", 2, 1), step("2026-12-01", "2026-12-08", 1, 0)] };
  const routes: Route[] = [
    releaseList,
    { name: "diffs", match: ds("/diffs/2026-11-24/to/2026-12-08/tldrs"), reply: diffs },
    { name: "too old", match: ds("/diffs/2026-11-17/to/2026-12-08/tldrs"), status: 404, reply: { error: "No diffs available for that release." } },
    fileSizes(path => (path.startsWith("/updates/") ? 40_000_000 : 60_000)),
  ];
  await withKey("test-key", () => withServer(routes, async h => {
    const { text, data } = await call(h, "dataset_updates", { dataset: "tldrs", from_release: "2026-11-24" });
    assert.equal(data.end_release, "2026-12-08", "to_release is the latest unless given");
    assert.equal(data.steps.length, 2);
    assert.deepEqual(data.steps[0].update_files.map((f: any) => [f.name, f.bytes]), [["u0.gz", 40_000_000], ["u1.gz", 40_000_000]]);
    assert.deepEqual(data.steps[0].delete_files.map((f: any) => [f.name, f.bytes]), [["d0.gz", 60_000]], "each size is on its own file");
    assert.deepEqual(data.steps[1].delete_files, []);
    assert.equal(data.file_count, 4);
    assert.equal(data.total_bytes, 120_060_000);
    assert.equal(data.expires_at, "2026-12-19T20:08:37.000Z");
    assert.match(text, /^## Updates to "tldrs" from release 2026-11-24 to 2026-12-08\n2 steps, one per release; 4 files, 120 MB in all\.\nApply the steps in order\./);
    assert.match(text, /^- 2026-11-24 → 2026-12-01: 2 update files \(80 MB\), 1 delete file \(60 kB\)\n- 2026-12-01 → 2026-12-08: 1 update file \(40 MB\), 0 delete files$/m);
    assert.doesNotMatch(text, /amazonaws/);

    const linked = await call(h, "dataset_updates", { dataset: "tldrs", from_release: "2026-11-24", to_release: "2026-12-08", include_links: true });
    assert.match(linked.text, /^1\. \[2026-11-24 → 2026-12-01, update\] u0\.gz — 40 MB\n   https:\/\/ai2-s2ag\.s3\.amazonaws\.com\/updates\//m);
    assert.match(linked.text, /^3\. \[2026-11-24 → 2026-12-01, delete\] d0\.gz — 60 kB$/m);
    assert.match(linked.text, /^4\. \[2026-12-01 → 2026-12-08, update\] u0\.gz — 40 MB$/m);

    const asked = h.calls.length;
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ dataset: "tldrs", from_release: "latest" }, /from_release is the release your copy is at now, so it cannot be "latest"/],
      [{ dataset: "tldrs", from_release: "2026-12-08" }, /A copy at release 2026-12-08 is already at release 2026-12-08: there is nothing to apply\./],
      [{ dataset: "tldrs", from_release: "2026-12-01", to_release: "2026-11-24" }, /from_release must be the earlier of the two: 2026-12-01 is after 2026-11-24\./],
      [{ dataset: "tldrs", from_release: "2026-11-25" }, /There is no release dated 2026-11-25\. The releases on either side are 2026-11-24 and 2026-12-01\./],
    ];
    for (const [args, message] of cases) {
      const refused = await call(h, "dataset_updates", args);
      assert.equal(refused.result.isError, true);
      assert.match(refused.text, message);
    }
    assert.equal(h.calls.length, asked, "none of those was sent");

    const old = await call(h, "dataset_updates", { dataset: "tldrs", from_release: "2026-11-17" });
    assert.equal(old.result.isError, true);
    assert.match(old.text, /^Semantic Scholar has no updates from that release: it keeps them only from more recent ones\. Start from a later release, or download the whole dataset afresh with dataset_files\.$/);
  }));
});

test("a long run of updates keeps its links out of the way and its text short", async () => {
  // 60 weekly steps of 8 files: 480 links of about 200 characters each
  const dates = Array.from({ length: 61 }, (_, i) => new Date(Date.UTC(2025, 9, 7) + i * 7 * 86_400_000).toISOString().slice(0, 10));
  const diffs = {
    dataset: "papers", start_release: dates[0], end_release: dates[60],
    diffs: dates.slice(1).map((to, i) => ({
      from_release: dates[i], to_release: to,
      update_files: [0, 1, 2, 3].map(n => fileLink(`updates/${dates[i]}-to-${to}/papers/${"u".repeat(60)}${n}.gz`)),
      delete_files: [0, 1, 2, 3].map(n => fileLink(`deletes/${dates[i]}-to-${to}/papers/${"d".repeat(60)}${n}.gz`)),
    })),
  };
  const routes: Route[] = [
    { name: "releases", match: ds("/release/"), reply: dates },
    { name: "diffs", match: ds(`/diffs/${dates[0]}/to/${dates[60]}/papers`), reply: diffs },
    fileSizes(() => 5_000_000),
  ];
  await withKey("test-key", () => withServer(routes, async h => {
    const plain = await call(h, "dataset_updates", { dataset: "papers", from_release: dates[0] });
    assert.equal(plain.data.file_count, 480);
    assert.equal(plain.data.steps.length, 60);
    assert.ok(plain.text.length < 8000, `the text is ${plain.text.length} characters`);
    // Sizes are asked for only so many files, the first to be applied; the rest are left unknown and no total is claimed
    const sized = plain.data.steps.flatMap((s: any) => [...s.update_files, ...s.delete_files]).filter((f: any) => f.bytes != null).length;
    assert.equal(sized, 240);
    assert.equal(h.calls.filter(c => c.url.hostname === FILE_HOST).length, 240);
    assert.equal(plain.data.total_bytes, null);
    assert.match(plain.text, /60 steps, one per release; 480 files; the 240 whose size could be read come to 1\.2 GB\./);

    const linked = await call(h, "dataset_updates", { dataset: "papers", from_release: dates[0], include_links: true });
    assert.ok(linked.text.length < LONGEST_TEXT + 6000, `with links the text is ${linked.text.length} characters`);
    assert.match(linked.text, /This list is too long to give whole: 1–\d+ in full, \d+–\d+ in one line each, and \d+–480 are not listed here\. Every file and its link is in the view/);
  }));
});

// ---------- snowball_papers ----------

const LINK_FIELDS = "paperId,year,citationCount,isInfluential,intents";
/** A citation as the snowballing asks for it: the paper at the far end, and what the link is. */
const tie = (side: "citedPaper" | "citingPaper", n: number | null, over: { influential?: boolean; intents?: string[]; year?: number | null; citations?: number } = {}) => ({
  isInfluential: over.influential ?? false, intents: over.intents ?? [],
  [side]: n == null ? { paperId: null } : { paperId: sha(n), year: over.year === undefined ? 2020 : over.year, citationCount: over.citations ?? n },
});
const cited = (n: number | null, over = {}) => tie("citedPaper", n, over);
const citing = (n: number | null, over = {}) => tie("citingPaper", n, over);
/** Papers by ID, as the batch endpoint gives them: the ID's number says which paper. */
const byId: Route = { name: "papers by ID", match: post("/paper/batch"), reply: (c: any) => (c.body.ids as string[]).map(id => (/^0+\d+$/.test(id) && Number(id) < 9000 ? paper(Number(id)) : null)) };
const linksOf = (n: number, side: "references" | "citations", data: unknown[], more: Record<string, unknown> = {}): Route =>
  ({ name: `${side} of ${n}`, match: get(`/paper/${sha(n)}/${side}`, { fields: LINK_FIELDS, offset: "0" }), reply: { offset: 0, data, ...more } });
const asked = (h: Harness, n: number, side: string) => h.calls.filter(c => c.url.pathname === `/graph/v1/paper/${sha(n)}/${side}`);

test("snowball_papers gathers what the seeds cite and what cites them, and ranks by seeds linked", async () => {
  const routes: Route[] = [
    byId,
    linksOf(1, "references", [cited(10), cited(11, { influential: true, intents: ["methodology"] }), cited(2), cited(null)]),
    linksOf(1, "citations", [citing(20), citing(21, { citations: 400 })]),
    linksOf(2, "references", [cited(10), cited(12)]),
    linksOf(2, "citations", [citing(20, { intents: ["background"] }), citing(1)]),
    linksOf(3, "references", [cited(10, { intents: ["background"] })]),
    linksOf(3, "citations", [citing(20), citing(22, { year: 2024 })]),
  ];
  await withServer(routes, async h => {
    const { text, data } = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2), sha(3), "DOI:10.9999/unknown"] });
    // 10 and 20 are linked to all three seeds; 20 comes first as the more cited. Then 11 (influential), 21 (most cited), 22, 12.
    assert.deepEqual(data.candidates.map((c: any) => Number(c.paper.id)), [20, 10, 11, 21, 22, 12]);
    assert.deepEqual(data.candidates.map((c: any) => c.seeds), [3, 3, 1, 1, 1, 1]);
    assert.deepEqual(data.by_seeds, [{ seeds: 3, papers: 2 }, { seeds: 1, papers: 4 }]);
    assert.equal(data.candidates_total, 6);
    assert.deepEqual(data.candidates[1].links, [
      { seed: 1, kind: "cited_by_seed", influential: false, intents: [] },
      { seed: 2, kind: "cited_by_seed", influential: false, intents: [] },
      { seed: 3, kind: "cited_by_seed", influential: false, intents: ["background"] },
    ]);
    assert.deepEqual([data.candidates[0].cited_by_seeds, data.candidates[0].cites_seeds], [0, 3]);
    assert.equal(data.candidates[1].paper.title, "Example paper 10", "the candidates returned are fetched in full");
    assert.deepEqual(data.not_found, ["DOI:10.9999/unknown"]);
    assert.deepEqual(data.seeds.map((s: any) => [s.number, s.state, s.references_read, s.references_unmatched, s.citations_read, s.linked_seeds]), [
      [1, "read", 3, 1, 2, 1], [2, "read", 2, 0, 2, 1], [3, "read", 1, 0, 2, 0],
    ]);
    assert.equal(data.waiting, 0);
    assert.match(text, /^## Snowballing from 3 seed papers/);
    assert.match(text, /6 candidate papers, the seeds themselves left out\. Linked to 3 seeds: 2; Linked to 1 seed: 4\./);
    assert.match(text, /1\. Example paper 1 \(2021\) — 3 references read \(1 more are not matched to a paper\) — 2 citing papers read — linked to 1 other seed — ID: `0+1`/);
    assert.match(text, /### 2\. Example paper 10 \(2020\)[\s\S]*?\*\*Linked to 3 of 3 seeds:\*\* cited by seeds 1, 2 and 3 \(background\)/);
    assert.match(text, /\*\*Linked to 1 of 3 seeds:\*\* cited by seed 1 \(influential, methodology\)/);
    assert.match(text, /Not known to Semantic Scholar: DOI:10\.9999\/unknown/);
    // Six links were read, and two batches asked for: the seeds, then the candidates
    assert.equal(h.calls.filter(c => c.method === "GET").length, 6);
    assert.deepEqual(h.calls.filter(c => c.method === "POST").map(c => (c.body!.ids as string[]).length), [4, 6]);
    assert.equal(asked(h, 1, "references")[0].url.searchParams.get("limit"), "1000");

    // Asking again with something changed reads nothing again: the links are held, and so are the papers
    const before = h.calls.length;
    const tight = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2), sha(3)], min_seeds: 2 });
    assert.deepEqual(tight.data.candidates.map((c: any) => Number(c.paper.id)), [20, 10]);
    assert.equal(tight.data.candidates_total, 2);
    assert.equal(tight.data.by_seeds.length, 2, "the count by seeds covers every candidate");
    assert.match(tight.text, /Kept: linked to at least 2 seeds\./);
    const forward = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2), sha(3)], direction: "forward", intent: "background" });
    assert.deepEqual(forward.data.candidates.map((c: any) => [Number(c.paper.id), c.seeds]), [[20, 1]], "only the link with that purpose counts");
    assert.deepEqual(forward.data.seeds.map((s: any) => s.references_read), [null, null, null]);
    assert.match(forward.text, /Forward only: the papers that cite the seeds\./);
    const recent = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2), sha(3)], year: "2024-", limit: 1 });
    assert.deepEqual(recent.data.candidates.map((c: any) => Number(c.paper.id)), [22]);
    const none = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2), sha(3)], min_seeds: 4 });
    assert.equal(none.data.candidates.length, 0);
    assert.match(none.text, /None is linked to 4 seeds or more\. Pass a lower min_seeds\./);
    assert.equal(h.calls.length, before, "nothing was asked of Semantic Scholar again");

    // The candidates last returned are what an export takes
    const file = await call(h, "export_papers", { format: "csv" });
    assert.equal(file.data.records, 1);
    assert.match(file.data.content, /Example paper 22/);
  });
});

test("snowball_papers stops starting seeds when its time is up, and carries on from there when asked again", async () => {
  const { snowballBudget } = await import("../../server/tools/snowball.js");
  const routes: Route[] = [byId];
  for (const n of [1, 2, 3]) routes.push(linksOf(n, "references", [cited(10)]), linksOf(n, "citations", [citing(20 + n)]));
  await withServer(routes, async h => {
    await call(h, "snowball_papers", { seed_ids: [sha(1)] });
    snowballBudget.ms = -1;
    const part = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2), sha(3)] });
    assert.deepEqual(part.data.seeds.map((s: any) => s.state), ["read", "waiting", "waiting"], "the seed already read costs nothing, so it is used");
    assert.equal(part.data.waiting, 2);
    assert.deepEqual(part.data.candidates.map((c: any) => Number(c.paper.id)), [21, 10]);
    assert.match(part.text, /\*\*1 of the 3 seeds have been read so far\*\*/);
    assert.ok(part.text.includes(`Call snowball_papers again with these seed_ids and the same other arguments: ${JSON.stringify([sha(1), sha(2), sha(3)])}`));
    assert.match(part.text, /2\. Example paper 2 \(2022\) — not read yet/);
    assert.ok(!part.result.isError);

    snowballBudget.ms = 60_000;
    const whole = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2), sha(3)] });
    assert.deepEqual(whole.data.seeds.map((s: any) => s.state), ["read", "read", "read"]);
    assert.equal(whole.data.candidates[0].seeds, 3);
    assert.ok(!/have been read so far/.test(whole.text));
    for (const n of [1, 2, 3]) for (const side of ["references", "citations"]) assert.equal(asked(h, n, side).length, 1, `${side} of seed ${n} were read once`);
  });
});

test("snowball_papers reads a seed's citing papers as far as asked, newest first, and says when there are more", async () => {
  const many = (from: number, count: number) => Array.from({ length: count }, (_, i) => citing(1000 + from + i));
  const page = (offset: number, limit: number, count: number, next: number | null): Route => ({
    name: `citations from ${offset}`, match: get(`/paper/${sha(1)}/citations`, { offset: String(offset), limit: String(limit) }),
    reply: { offset, ...(next != null ? { next } : {}), data: many(offset, count) },
  });
  const routes: Route[] = [
    { name: "papers by ID", match: post("/paper/batch"), reply: (c: any) => (c.body.ids as string[]).map(id => paper(Number(id), Number(id) === 1 ? { citationCount: 2500 } : {})) },
    page(0, 1000, 1000, 1000), page(1000, 500, 500, 1500), page(1500, 1000, 1000, null),
  ];
  await withServer(routes, async h => {
    const first = await call(h, "snowball_papers", { seed_ids: [sha(1)], direction: "forward", citations_per_seed: 1500, limit: 2 });
    assert.deepEqual(first.data.seeds.map((s: any) => [s.citations_read, s.citations_cut]), [[1500, true]]);
    assert.equal(first.data.candidates_total, 1500);
    assert.match(first.text, /the newest 1,500 of its 2,500 citing papers read/);
    assert.match(first.text, /For seed 1 only the newest citing papers were read/);
    assert.match(first.text, /With one seed every candidate is linked once/);
    assert.match(first.text, /### The 2 most connected of 1,500 candidates/);
    // Asking for more carries on from where the reading stopped
    const more = await call(h, "snowball_papers", { seed_ids: [sha(1)], direction: "forward", citations_per_seed: 3000, limit: 2 });
    assert.deepEqual(more.data.seeds.map((s: any) => [s.citations_read, s.citations_cut]), [[2500, false]]);
    assert.deepEqual(asked(h, 1, "citations").map(c => c.url.searchParams.get("offset")), ["0", "1000", "1500"]);
    assert.equal(asked(h, 1, "references").length, 0, "forward only: the references are not read");
  });
});

test("snowball_papers says when a publisher withholds a seed's references, and so does paper_references", async () => {
  const notice = "Notice: The following paper fields have been elided by the publisher: {'references'}. Paper or abstract available at https://doi.org/10.1234/example.1.";
  const withheld = { offset: 0, data: null, citingPaperInfo: { openAccessPdf: { url: "", status: "CLOSED", license: null, disclaimer: notice }, title: "Example paper 1" } };
  const routes: Route[] = [
    byId,
    { name: "references of 1", match: get(`/paper/${sha(1)}/references`), reply: withheld },
    linksOf(1, "citations", [citing(20)]),
    linksOf(2, "references", []),
    linksOf(2, "citations", [citing(20)]),
    { name: "header", match: get(`/paper/${sha(1)}`), reply: paper(1) },
  ];
  await withServer(routes, async h => {
    const { text, data } = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2)] });
    assert.deepEqual(data.seeds.map((s: any) => [s.references_withheld, s.references_read]), [[true, 0], [false, 0]]);
    assert.match(text, /\*\*The publisher of seed 1 withholds its reference list from Semantic Scholar\*\*, so the papers it cites are not among the candidates\./);
    assert.match(text, /1\. Example paper 1 \(2021\) — its 30 references are withheld by the publisher — 1 citing paper read/);
    assert.match(text, /2\. Example paper 2 \(2022\) — Semantic Scholar lists no references for it — 1 citing paper read/);
    assert.equal(data.candidates[0].seeds, 2);

    const refs = await call(h, "paper_references", { paper_id: sha(1) });
    assert.equal(refs.data.withheld, true);
    assert.equal(refs.data.citations.length, 0);
    assert.match(refs.text, /The publisher of this paper withholds its reference list from Semantic Scholar/);
  });
});

test("snowball_papers goes on past a seed it cannot read, and stops at a failure that would meet the next seed too", async () => {
  const routes: Route[] = [
    byId,
    linksOf(1, "references", [cited(10)]), { name: "citations of 1", match: get(`/paper/${sha(1)}/citations`), reply: { error: "Paper not found" }, status: 404 },
    linksOf(2, "references", [cited(10)]), linksOf(2, "citations", []),
    { name: "references of 3", match: get(`/paper/${sha(3)}/references`), reply: { message: "Internal server error" }, status: 500 },
    linksOf(4, "references", [cited(10)]), linksOf(4, "citations", []),
  ];
  await withServer(routes, async h => {
    const { text, data, result } = await call(h, "snowball_papers", { seed_ids: [sha(1), sha(2), sha(3), sha(4)] });
    assert.ok(!result.isError);
    assert.deepEqual(data.seeds.map((s: any) => s.state), ["failed", "read", "failed", "waiting"]);
    assert.equal(data.waiting, 1);
    assert.match(data.seeds[2].problem, /not answering at the moment \(HTTP 500\)/);
    assert.deepEqual(data.candidates.map((c: any) => [Number(c.paper.id), c.seeds]), [[10, 1]], "only the seed read in full is counted");
    assert.match(text, /\*\*1 of the 4 seeds have been read so far\*\*/);
    assert.match(text, /2 seeds could not be read \(see the list of seeds\)\. The next call tries again\./);
    assert.match(text, /3\. Example paper 3 \(2023\) — could not be read: Semantic Scholar is not answering at the moment/);
    assert.equal(asked(h, 3, "references").length, 4, "a server error is tried again three times");
    assert.equal(asked(h, 4, "references").length, 0, "the seed after it is left for the next call");
  });
});

test("snowball_papers starts from the most recent results when no seeds are named, and refuses what it cannot read", async () => {
  const routes: Route[] = [
    { name: "search", match: get("/paper/search"), reply: { total: 2, offset: 0, data: [paper(1), paper(2)] } },
    byId,
    linksOf(1, "references", [cited(10)]), linksOf(1, "citations", []),
    linksOf(2, "references", [cited(10)]), linksOf(2, "citations", []),
  ];
  await withServer(routes, async h => {
    const nothing = await call(h, "snowball_papers", {});
    assert.equal(nothing.data.seeds_from, "none");
    assert.match(nothing.text, /There are no papers to start from\. Pass seed_ids, or run a search first\./);
    const unknown = await call(h, "snowball_papers", { seed_ids: ["DOI:10.9999/unknown"] });
    assert.match(unknown.text, /None of the seed papers named is known to Semantic Scholar\. Not known to Semantic Scholar: DOI:10\.9999\/unknown/);

    await call(h, "paper_search", { query: "seeds" });
    const { text, data } = await call(h, "snowball_papers", {});
    assert.equal(data.seeds_from, "last_results");
    assert.deepEqual(data.seeds.map((s: any) => Number(s.id)), [1, 2]);
    assert.deepEqual(data.candidates.map((c: any) => [Number(c.paper.id), c.seeds]), [[10, 2]]);
    assert.match(text, /The seeds are the most recent list of papers\./);

    const year = await h.client.callTool({ name: "snowball_papers", arguments: { seed_ids: [sha(1)], year: "lately" } });
    assert.ok(year.isError);
    assert.match(textOf(year), /The year "lately" is not one this tool reads/);
    const tooMany = await h.client.callTool({ name: "snowball_papers", arguments: { seed_ids: Array.from({ length: 51 }, (_, i) => sha(i + 1)) } });
    assert.ok(tooMany.isError);
    const tooFew = await h.client.callTool({ name: "snowball_papers", arguments: { seed_ids: [sha(1)], citations_per_seed: 50 } });
    assert.ok(tooFew.isError);
  });
});

test("a long list of candidates stays readable in the text and whole in the view", async () => {
  const routes: Route[] = [byId, linksOf(1, "references", Array.from({ length: 300 }, (_, i) => cited(100 + i))), linksOf(1, "citations", [])];
  await withServer(routes, async h => {
    const { text, data } = await call(h, "snowball_papers", { seed_ids: [sha(1)], limit: 300 });
    assert.equal(data.candidates.length, 300);
    assert.ok(text.length < LONGEST_TEXT, `${text.length} characters`);
    assert.match(text, /This list is too long to give whole: 1–\d+ in full, \d+–\d+ in one line each/);
    assert.match(text, /— linked to 1 seed: cited by seed 1 — ID: `/);
    assert.match(text, /pass a smaller limit or a higher min_seeds/);
  });
});

test("a failed call leaves nothing to export, and one that reads the most recent list leaves it there", async () => {
  const refused = { error: "Unrecognized or unsupported fields: [x]" };
  const routes: Route[] = [
    { name: "search", match: get("/paper/search", { query: "first" }), reply: { total: 2, offset: 0, data: [paper(301), paper(302)] } },
    { name: "empty search", match: get("/paper/search", { query: "nothing" }), reply: { total: 0, offset: 0, data: [] } },
    { name: "refused search", match: get("/paper/search", { query: "second" }), reply: refused, status: 400 },
    { name: "no match", match: get("/paper/search/match"), reply: { error: "Title match not found" }, status: 404 },
    { name: "unknown paper", match: get(`/paper/${sha(399)}`), reply: { error: "Paper not found" }, status: 404 },
    { name: "refused author", match: get("/author/9"), reply: refused, status: 400 },
    linksOf(301, "references", [cited(310)]), linksOf(301, "citations", []),
    linksOf(302, "references", [cited(310)]), linksOf(302, "citations", []),
    { name: "refused batch", match: post("/paper/batch"), reply: refused, status: 400 },
  ];
  await withServer(routes, async h => {
    const search = () => call(h, "paper_search", { query: "first" });
    const held = async () => (await call(h, "export_papers", { format: "ris" })).data.records;

    await search();
    assert.equal(await held(), 2);
    await call(h, "paper_search", { query: "nothing" });
    assert.equal(await held(), 2, "a search that finds nothing leaves the earlier list");
    const tooFar = await call(h, "paper_search", { query: "first", offset: 950, limit: 100 });
    assert.equal(tooFar.result.isError, true);
    assert.equal(await held(), 2, "and so does a request refused before anything is asked");

    const failing: [string, Record<string, unknown>][] = [
      ["paper_search", { query: "second" }],
      ["paper_match", { query: "No such title" }],
      ["paper_get", { paper_id: sha(399) }],
      ["author_papers", { author_id: "9" }],
      ["snowball_papers", { seed_ids: [sha(301), sha(302)] }],
      ["cluster_papers", { paper_ids: [sha(301), sha(302)] }],
    ];
    for (const [tool, args] of failing) {
      await search();
      const failed = await call(h, tool, args);
      assert.equal(failed.result.isError, true, `${tool} fails: ${failed.text}`);
      const after = await call(h, "export_papers", { format: "ris" });
      assert.equal(after.data.records, 0, `after ${tool} failed, the earlier search is not there to export`);
      assert.match(after.text, /Nothing to export/);
    }

    for (const tool of ["snowball_papers", "cluster_papers"]) {
      await search();
      const failed = await call(h, tool, {});
      assert.equal(failed.result.isError, true, `${tool} fails: ${failed.text}`);
      assert.equal(await held(), 2, `${tool} read the most recent list, and leaves it for another try`);
    }
  });
});
