// The whole path a host uses, with Semantic Scholar's replies canned:
// tool lookup, input checks, the request sent, and the result's two halves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { UI_FILES } from "../../server/resources/ui-resources.js";
import { EXPORT_MAX_PAPERS } from "../../server/constants.js";
import { author, get, paper, post, rec, sha, startHarness, textOf, type Harness, type Route } from "../helpers/harness.js";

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

const papers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => paper(from + i));

test("every tool has a view, and every view is served", async () => {
  await withServer([], async h => {
    const { tools } = await h.client.listTools();
    assert.equal(tools.length, 18);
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
