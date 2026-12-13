// Every tool once against the real Semantic Scholar API: `npm run test:live`.
//
// Not part of `npm test`: it needs the network, and without an API key the
// shared allowance is often used up. Set SEMANTICSCHOLAR_API_KEY to run it.
// It checks what only the real service can confirm — that the fields and
// filters each tool sends are accepted, and that replies have the shape the
// views read.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../../server/create-server.js";
import { apiKey } from "../../server/services/s2-client.js";

const SCAFFOLDS = "95ebe37c856e914b760bc5db63561f461ec444cc"; // Cohan et al. 2019, "Structural Scaffolds for Citation Intent Classification…"
const SPECTER = "ARXIV:2004.07180";
const COHAN = "2527954";

let client: Client;
let close: () => Promise<void>;

before(async () => {
  if (!apiKey()) console.warn("No API key set: expect refusals for going too fast.");
  const server = createServer();
  client = new Client({ name: "live-test", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  close = async () => { await client.close(); await server.close(); };
});
after(() => close());

async function call<T = any>(name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  const text = ((result.content ?? []) as { text?: string }[]).map(c => c.text ?? "").join("\n");
  assert.ok(!result.isError, `${name} failed: ${text}`);
  return result.structuredContent as T;
}

test("paper_search: every filter is accepted, and results carry a TLDR", async () => {
  const out = await call("paper_search", {
    query: "citation intent classification", year: "2018-", fields_of_study: "Computer Science",
    publication_types: "JournalArticle,Conference", open_access_pdf: true, min_citation_count: 5, limit: 5,
  });
  assert.ok(out.page.total > 0 && out.papers.length > 0);
  assert.ok(out.papers.every((p: any) => p.year >= 2018 && p.citation_count >= 5 && p.open_access));
  assert.ok(out.papers.some((p: any) => p.tldr), "at least one TLDR");
  const dated = await call("paper_search", { query: "citation intent", publication_date: "2020-01-01:2021-12-31", venue: "ACL", limit: 3 });
  assert.ok(dated.papers.every((p: any) => p.year === 2020 || p.year === 2021));
});

test("paper_search_bulk: boolean syntax and sorting", async () => {
  const out = await call("paper_search_bulk", { query: '"citation intent" + classification', sort: "citationCount:desc", limit: 5 });
  assert.ok(out.total > 5);
  assert.equal(out.papers.length, 5);
  const counts = out.papers.map((p: any) => p.citation_count);
  assert.deepEqual(counts, [...counts].sort((x, y) => y - x));
  const next = await call("paper_search_bulk", { query: '"citation intent" + classification', sort: "citationCount:desc", limit: 5, offset: 5 });
  assert.notEqual(next.papers[0].id, out.papers[0].id);
});

test("paper_match and paper_autocomplete find a paper by its title", async () => {
  const out = await call("paper_match", { query: "Structural Scaffolds for Citation Intent Classification in Scientific Publications" });
  assert.equal(out.id, SCAFFOLDS);
  assert.ok(out.matched.score > 0);
  assert.ok(out.bibtex && out.tldr);
  const auto = await call("paper_autocomplete", { query: "structural scaffolds for citation int" });
  assert.ok(auto.matches.some((m: any) => m.id === SCAFFOLDS));
});

test("paper_get reads a bare DOI, an arXiv address and a Semantic Scholar page address", async () => {
  const byDoi = await call("paper_get", { paper_id: "10.18653/v1/N19-1361" });
  assert.equal(byDoi.id, SCAFFOLDS);
  assert.ok(byDoi.bibtex.startsWith("@"));
  assert.ok(byDoi.tldr && byDoi.abstract && byDoi.s2_fields_of_study.length > 0);
  const byArxiv = await call("paper_get", { paper_id: "https://arxiv.org/abs/1904.01608" });
  assert.equal(byArxiv.id, SCAFFOLDS);
  const byPage = await call("paper_get", { paper_id: `https://www.semanticscholar.org/paper/Structural-Scaffolds/${SCAFFOLDS}` });
  assert.equal(byPage.id, SCAFFOLDS);
  // Semantic Scholar wants a PubMed Central ID without its "PMC"
  // The record can carry another of the article's PMC numbers, so the title is what is checked.
  const byPmc = await call("paper_get", { paper_id: "PMC2323736" });
  assert.match(byPmc.title, /gelatin/i);
  assert.match(byPmc.pmcid, /^PMC\d+$/);
});

test("paper_batch reports what was not found", async () => {
  const out = await call("paper_batch", { paper_ids: ["10.18653/v1/N19-1361", SPECTER, "DOI:10.9999/no-such-paper-xyz"] });
  assert.equal(out.papers.length, 2);
  assert.deepEqual(out.not_found, ["DOI:10.9999/no-such-paper-xyz"]);
  // When every ID is unknown Semantic Scholar refuses the request; the tool still answers
  const none = await call("paper_batch", { paper_ids: ["DOI:10.9999/no-such-paper-xyz"] });
  assert.deepEqual([none.papers.length, none.not_found.length], [0, 1]);
});

test("paper_citations: passages, intents and the date filter", async () => {
  const out = await call("paper_citations", { paper_id: SCAFFOLDS, limit: 200 });
  assert.equal(out.paper.id, SCAFFOLDS);
  assert.ok(out.paper.citation_count > 300);
  assert.equal(out.citations.length, 200);
  assert.ok(out.counts.with_context > 0 && out.counts.background > 0 && out.counts.influential > 0);
  const withText = out.citations.find((c: any) => c.contexts.length > 0);
  assert.ok(withText.contexts[0].text.length > 20);
  assert.ok(out.citations.some((c: any) => c.paper.abstract), "citing papers carry abstracts");
  const recent = await call("paper_citations", { paper_id: SCAFFOLDS, limit: 300, publication_date: "2021-01-01:2022-12-31", intent: "methodology" });
  assert.equal(recent.page.total, null, "no total is known for a date range");
  assert.ok(recent.citations.length > 0 && recent.citations.length < recent.fetched);
  assert.ok(recent.citations.every((c: any) => [2021, 2022].includes(c.paper.year) && c.intents.includes("methodology")));
});

test("paper_references: what a paper cites, and how", async () => {
  const out = await call("paper_references", { paper_id: SCAFFOLDS, limit: 100 });
  assert.ok(out.citations.length > 20);
  assert.ok(out.counts.with_context > 0);
  const influential = await call("paper_references", { paper_id: SCAFFOLDS, influential_only: true });
  assert.ok(influential.citations.length > 0 && influential.citations.every((c: any) => c.influential));
});

test("authors: search, profile, several at once, papers, and a paper's authors", async () => {
  const found = await call("author_search", { query: "Arman Cohan", limit: 5 });
  assert.ok(found.authors.length > 0);
  const one = await call("author_get", { author_id: `https://www.semanticscholar.org/author/Arman-Cohan/${COHAN}` });
  assert.equal(one.id, COHAN);
  assert.ok(one.h_index > 20);
  const many = await call("author_batch", { author_ids: [COHAN, "145585097", "999999999999"] });
  assert.equal(many.authors.length, 2);
  assert.deepEqual(many.not_found, ["999999999999"]);
  const none = await call("author_batch", { author_ids: ["999999999999"] });
  assert.deepEqual([none.authors.length, none.not_found.length], [0, 1]);
  const papers = await call("author_papers", { author_id: COHAN, publication_date: "2023-01-01:", limit: 20 });
  assert.ok(papers.papers.length > 0 && papers.papers.every((p: any) => p.year >= 2023));
  assert.equal(papers.author.id, COHAN);
  const authors = await call("paper_authors", { paper_id: SCAFFOLDS });
  assert.ok(authors.authors.some((a: any) => a.id === COHAN));
});

test("recommendations: from one paper, and from lists", async () => {
  const one = await call("recommendations_for_paper", { paper_id: SCAFFOLDS, from: "all-cs", limit: 5 });
  assert.equal(one.papers.length, 5);
  assert.equal(one.positive[0].id, SCAFFOLDS);
  const lists = await call("recommendations_from_lists", { positive_paper_ids: [SCAFFOLDS, SPECTER], negative_paper_ids: ["ARXIV:1706.03762"], limit: 5 });
  assert.ok(lists.papers.length > 0);
  assert.equal(lists.positive.length, 2);
  assert.ok(lists.positive.every((s: any) => s.title));
});

test("snippet_search: passages, and every filter is accepted", async () => {
  const out = await call("snippet_search", { query: "how are citation intents classified with scaffolds", limit: 10 });
  assert.ok(out.count > 0 && out.groups.length > 0);
  assert.ok(out.groups[0].snippets[0].text.length > 20);
  assert.match(out.groups[0].id, /^CorpusId:\d+$/);
  const filtered = await call("snippet_search", {
    query: "citation intent classification", limit: 5, year: "2019-", fields_of_study: "Computer Science", min_citation_count: 10,
    venue: "ACL,NAACL,EMNLP", inserted_before: "2026-01-01",
  });
  assert.ok(filtered.groups.length >= 0);
  const within = await call("snippet_search", { query: "structural scaffolds", limit: 5, paper_ids: [SCAFFOLDS] });
  assert.ok(within.groups.length <= 1);
  const byAuthor = await call("snippet_search", { query: "citation intent", limit: 5, authors: "Arman Cohan", publication_date: "2019-01-01:2020-12-31" });
  assert.ok(byAuthor.groups.length >= 0);
});

test("export_papers: the last results, and papers by ID", async () => {
  await call("paper_search", { query: "scientific document representation citation-informed transformers", limit: 3 });
  const last = await call("export_papers", { format: "ris" });
  assert.equal(last.records, 3);
  assert.ok(last.content.startsWith("TY  - "));
  const byId = await call("export_papers", { format: "bibtex", paper_ids: [SCAFFOLDS, SPECTER, "DOI:10.9999/no-such-paper-xyz"] });
  assert.equal(byId.records, 2);
  assert.deepEqual(byId.not_found, ["DOI:10.9999/no-such-paper-xyz"]);
  assert.ok(byId.content.includes("@"));
  const csv = await call("export_papers", { format: "csv", paper_ids: [SCAFFOLDS], include_abstracts: false });
  assert.ok(csv.content.startsWith("s2_paper_id,"));
});

test("check_references: real, altered and invented references", async () => {
  const out = await call("check_references", { references: [
    "10.18653/v1/N19-1361",
    "Cohan, A., Ammar, W., van Zuylen, M., & Cady, F. (2019). Structural scaffolds for citation intent classification in scientific publications. In Proceedings of NAACL-HLT (pp. 3586–3596).",
    "Vaswani A, Shazeer N, Parmar N, et al. Attention is all you need. Adv Neural Inf Process Syst. 2017;30:5998-6008.",
    "Devlin, Jacob, et al. “BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding.” Proceedings of NAACL-HLT, 2019, pp. 4171–86.",
    "[7] K. He, X. Zhang, S. Ren, and J. Sun, \"Deep residual learning for image recognition,\" in Proc. IEEE CVPR, 2016, pp. 770-778.",
    "Henderson, T., & Okafor, L. (2021). Transformer-based detection of fabricated citations in systematic reviews. Journal of Scholarly Verification, 14(2), 233–251.",
    "Vaswani A, Shazeer N, Parmar N, et al. Attention is all you need. Adv Neural Inf Process Syst. 2017. doi:10.18653/v1/N19-1361",
    "Cohan, A., Ammar, W., van Zuylen, M., & Cady, F. (2012). Structural scaffolds for citation intent classification in scientific publications.",
    "arXiv:2004.07180",
    "PMC2323736",
  ] });
  const got = out.results.map((r: any) => [r.status, r.method]);
  assert.deepEqual(got.slice(0, 5), [["matched", "doi"], ["likely", "title_match"], ["likely", "title_match"], ["likely", "title_match"], ["likely", "title_match"]]);
  assert.equal(out.results[1].paper.id, SCAFFOLDS);
  assert.equal(out.results[5].status, "not_found", "an invented reference is not found");
  assert.equal(out.results[6].status, "possible", "a DOI that leads to a different paper is flagged");
  assert.match(out.results[6].notes[0], /title does not match/);
  assert.equal(out.results[7].status, "possible", "a wrong year is flagged");
  assert.deepEqual(got.slice(8), [["matched", "arxiv"], ["matched", "pmcid"]]);
  assert.equal(out.summary.total, 10);
});

test("cluster_papers: a search grouped by SPECTER2 embeddings, then regrouped", async () => {
  const out = await call("cluster_papers", { query: "citation intent classification", limit: 100, seed_paper_id: SCAFFOLDS });
  assert.equal(out.source.kind, "search");
  assert.ok(out.placed >= 80, `${out.placed} of 100 papers have an embedding`);
  assert.ok(out.groups.length >= 3 && out.groups.length <= 10, `${out.groups.length} groups`);
  assert.equal(out.groups.reduce((sum: number, g: any) => sum + g.size, 0), out.placed);
  assert.ok(out.groups.every((g: any, i: number) => i === 0 || g.size <= out.groups[i - 1].size), "largest group first");
  assert.ok(out.groups.some((g: any) => g.terms.length > 0), "some group has telling title words");
  assert.ok(out.map_kept > 0 && out.map_kept < 1);
  assert.equal(out.seed.id, SCAFFOLDS);
  const likeness = out.groups.flatMap((g: any) => g.papers.map((m: any) => m.seed_similarity));
  assert.ok(likeness.every((s: number) => s > 0 && s <= 1.0001));
  // The same papers into three groups, by ID: nothing new is needed from Semantic Scholar
  const ids = out.groups.flatMap((g: any) => g.papers.map((m: any) => m.paper.id));
  const again = await call("cluster_papers", { paper_ids: ids, groups: 3 });
  assert.equal(again.groups.length, 3);
  assert.equal(again.placed, out.placed);
  // The papers citing a paper, fetched without their passages
  const citing = await call("cluster_papers", { citations_of: SCAFFOLDS, limit: 60 });
  assert.equal(citing.source.kind, "citations");
  assert.match(citing.source.label, /^Papers citing “Structural Scaffolds/);
  assert.ok(citing.placed >= 40 && citing.left_out > 0, `${citing.placed} placed, ${citing.left_out} left out`);
});

test("datasets: the releases, a dataset's files with sizes, and the changes since the release before", async () => {
  const list = await call("dataset_list", {});
  assert.match(list.release, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(list.release, list.latest);
  assert.equal(list.releases[0], list.latest, "the newest release is first");
  assert.ok(list.releases.length > 100);
  const names = list.datasets.map((d: any) => d.name);
  for (const name of ["papers", "abstracts", "citations", "tldrs", "publication-venues"]) assert.ok(names.includes(name), `${name} is a dataset`);
  assert.ok(list.datasets.every((d: any) => d.description && d.readme), "each has a description and documentation");

  // The smallest dataset: one file
  const files = await call("dataset_files", { dataset: "publication-venues" });
  assert.equal(files.release, list.latest);
  assert.ok(files.files.length >= 1);
  assert.ok(files.files.every((f: any) => f.url.startsWith("https://") && f.name.endsWith(".gz")));
  assert.ok(files.files.every((f: any) => f.bytes > 1_000_000), "sizes were read");
  assert.equal(files.total_bytes, files.files.reduce((sum: number, f: any) => sum + f.bytes, 0));
  assert.ok(Date.parse(files.expires_at) > Date.now() + 24 * 3600 * 1000, "the links last more than a day");
  assert.match(files.readme, /LICENSE/i);

  const updates = await call("dataset_updates", { dataset: "tldrs", from_release: list.releases[1] });
  assert.equal(updates.start_release, list.releases[1]);
  assert.equal(updates.end_release, list.latest);
  assert.equal(updates.steps.length, 1);
  assert.equal(updates.steps[0].to_release, list.latest);
  assert.equal(updates.file_count, updates.steps[0].update_files.length + updates.steps[0].delete_files.length);
});

test("snowball_papers: the papers two seeds cite and are cited by, and a reference list a publisher withholds", async () => {
  // Two papers on citation searching that cite each other's neighbourhood: Hirt et al. 2022 and Haddaway et al. 2022
  const seeds = ["DOI:10.1002/jrsm.1635", "DOI:10.1002/jrsm.1563"];
  const out = await call("snowball_papers", { seed_ids: seeds, limit: 20 });
  assert.deepEqual(out.seeds.map((s: any) => s.state), ["read", "read"]);
  assert.ok(out.seeds.every((s: any) => s.references_read > 10 && s.citations_read > 10), "both sides of both seeds were read");
  assert.equal(out.waiting, 0);
  assert.ok(out.candidates_total > 100, `${out.candidates_total} candidates`);
  assert.equal(out.candidates.length, 20);
  assert.equal(out.candidates[0].seeds, 2, "the best-connected paper is linked to both seeds");
  assert.ok(out.by_seeds[0].seeds === 2 && out.by_seeds[0].papers >= 1);
  const seedIds = new Set(out.seeds.map((s: any) => s.id));
  assert.ok(out.candidates.every((c: any) => !seedIds.has(c.paper.id) && c.paper.title && c.links.length >= 1), "no seed among the candidates, and each is fetched in full");
  assert.ok(out.candidates.every((c: any, i: number) => i === 0 || c.seeds <= out.candidates[i - 1].seeds), "the most connected first");
  const links = out.candidates.flatMap((c: any) => c.links);
  assert.ok(links.every((l: any) => (l.seed === 1 || l.seed === 2) && ["cited_by_seed", "cites_seed"].includes(l.kind)));

  // Changing what is kept reads nothing again, so it is quick
  const started = Date.now();
  const forward = await call("snowball_papers", { seed_ids: seeds, direction: "forward", min_seeds: 2, limit: 5 });
  assert.ok(forward.candidates.every((c: any) => c.cites_seeds === 2 && c.cited_by_seeds === 0));
  assert.ok(Date.now() - started < 6000, "nothing but the candidates was asked for");

  // Wohlin 2014, in ACM proceedings: its publisher withholds the reference list from Semantic Scholar
  const acm = await call("snowball_papers", { seed_ids: ["DOI:10.1145/2601248.2601268"], direction: "backward" });
  assert.equal(acm.seeds[0].references_withheld, true);
  assert.equal(acm.candidates_total, 0);
  const refs = await call("paper_references", { paper_id: "DOI:10.1145/2601248.2601268" });
  assert.equal(refs.withheld, true);
});
