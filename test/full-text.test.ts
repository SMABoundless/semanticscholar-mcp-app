// Where "Full text" links go: LibKey by default, LibKey for one library, a
// library's own link resolver or proxy, or nowhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bareDoi, describeFullTextConfig, fullTextLink, fullTextUrl, readFullTextConfig, type FullTextRef } from "../server/services/full-text.js";
import { csvColumns, toCsv } from "../server/services/export.js";
import { toPaper } from "../server/services/papers.js";
import { startHarness, textOf, get, paper, sha } from "./helpers/harness.js";

const REF: FullTextRef = {
  doi: "https://doi.org/10.7717/peerj.4375",
  pmid: "https://pubmed.ncbi.nlm.nih.gov/29456894",
  title: "The state of OA: a large-scale analysis",
  journal: "PeerJ",
  year: 2018,
  author: "Heather Piwowar",
  volume: "6",
  issue: null,
  firstPage: "e4375",
  type: "article",
  id: "0000000000000000000000000000000000004375",
};

const SETTINGS = ["FULL_TEXT_LINKS", "LIBKEY_LIBRARY_ID", "LINK_RESOLVER_URL", "FULL_TEXT_LINK_NAME"];

/** Runs with the given settings in the environment, then puts back what was there. */
async function withSettings(settings: Record<string, string>, run: () => Promise<void>): Promise<void> {
  const before = SETTINGS.map(key => [key, process.env[key]] as const);
  for (const key of SETTINGS) delete process.env[key];
  Object.assign(process.env, settings);
  try {
    await run();
  } finally {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("bareDoi accepts a DOI in any usual form and refuses anything else", () => {
  assert.equal(bareDoi("https://doi.org/10.7717/peerj.4375"), "10.7717/peerj.4375");
  assert.equal(bareDoi("10.7717/peerj.4375"), "10.7717/peerj.4375");
  assert.equal(bareDoi("doi:10.7717/peerj.4375"), "10.7717/peerj.4375");
  for (const not of [null, undefined, "", "CorpusId:4375", "https://example.org/not-a-doi"]) assert.equal(bareDoi(not), null);
});

test("with no settings, links go to LibKey with no library named", () => {
  const config = readFullTextConfig({});
  assert.equal(config.mode, "libkey");
  assert.deepEqual(config.warnings, []);
  assert.deepEqual(fullTextLink(REF, config), { url: "https://libkey.io/10.7717/peerj.4375", via: "LibKey" });
  assert.equal(fullTextLink({ ...REF, doi: null }, config), null, "LibKey needs a DOI");
  assert.match(describeFullTextConfig(config), /each reader chooses/);
});

test("a LibKey library number pins the links to that library", () => {
  const config = readFullTextConfig({ LIBKEY_LIBRARY_ID: " 603 " });
  assert.equal(fullTextUrl(REF, config), "https://libkey.io/libraries/603/10.7717/peerj.4375");
  assert.match(describeFullTextConfig(config), /library 603/);

  const wrong = readFullTextConfig({ LIBKEY_LIBRARY_ID: "northwestern" });
  assert.equal(fullTextUrl(REF, wrong), "https://libkey.io/10.7717/peerj.4375", "an unusable number falls back to the general link");
  assert.match(wrong.warnings[0], /not a library number/);
});

test("off removes the link, whatever else is set", () => {
  const config = readFullTextConfig({ FULL_TEXT_LINKS: "OFF", LIBKEY_LIBRARY_ID: "603", LINK_RESOLVER_URL: "https://resolver.example.edu/openurl" });
  assert.equal(config.mode, "off");
  assert.equal(fullTextLink(REF, config), null);
  assert.equal(describeFullTextConfig(config), "Full-text links: off");
});

test("a resolver address with no placeholders gets an OpenURL request added", () => {
  const config = readFullTextConfig({ LINK_RESOLVER_URL: "https://resolver.example.edu/openurl", FULL_TEXT_LINK_NAME: "Example University Library" });
  assert.equal(config.mode, "resolver", "setting a resolver is enough to use it");
  const link = fullTextLink(REF, config);
  assert.equal(link?.via, "Example University Library");
  const url = new URL(link!.url);
  assert.equal(url.origin + url.pathname, "https://resolver.example.edu/openurl");
  assert.equal(url.searchParams.get("url_ver"), "Z39.88-2004");
  assert.equal(url.searchParams.get("rft_val_fmt"), "info:ofi/fmt:kev:mtx:journal");
  assert.equal(url.searchParams.get("rft.genre"), "article");
  assert.deepEqual(url.searchParams.getAll("rft_id"), ["info:doi/10.7717/peerj.4375", "info:pmid/29456894"]);
  assert.equal(url.searchParams.get("rft.atitle"), "The state of OA: a large-scale analysis");
  assert.equal(url.searchParams.get("rft.jtitle"), "PeerJ");
  assert.equal(url.searchParams.get("rft.date"), "2018");
  assert.equal(url.searchParams.get("rft.volume"), "6");
  assert.equal(url.searchParams.get("rft.spage"), "e4375");
  assert.equal(url.searchParams.get("rft.aulast"), "Piwowar");
  assert.equal(url.searchParams.has("rft.issue"), false, "what is not known is left out");

  // Unlike LibKey, a resolver can look a work up by its title
  const byTitle = new URL(fullTextUrl({ title: "A report with no DOI", year: 2020 }, config)!);
  assert.equal(byTitle.searchParams.get("rft.atitle"), "A report with no DOI");
  assert.equal(byTitle.searchParams.has("rft_id"), false);
  assert.equal(fullTextUrl({ year: 2020 }, config), null, "nothing to identify the work by");

  const book = new URL(fullTextUrl({ ...REF, type: "book-chapter", journal: "A Handbook" }, config)!);
  assert.equal(book.searchParams.get("rft_val_fmt"), "info:ofi/fmt:kev:mtx:book");
  assert.equal(book.searchParams.get("rft.genre"), "bookitem");
  assert.equal(book.searchParams.get("rft.btitle"), "A Handbook");
});

test("an OpenURL base that already has a query keeps it", () => {
  const withQuery = readFullTextConfig({ LINK_RESOLVER_URL: "https://example.primo.exlibrisgroup.com/openurl/01EX/01EX:VIEW?vid=01EX:VIEW" });
  const url = fullTextUrl(REF, withQuery)!;
  assert.ok(url.startsWith("https://example.primo.exlibrisgroup.com/openurl/01EX/01EX:VIEW?vid=01EX:VIEW&url_ver=Z39.88-2004&"));
  const trailing = readFullTextConfig({ LINK_RESOLVER_URL: "https://resolver.example.edu/sfx?" });
  assert.ok(fullTextUrl(REF, trailing)!.startsWith("https://resolver.example.edu/sfx?url_ver="));
});

test("a template is filled in, and gives no link when the work lacks what it asks for", () => {
  const proxy = readFullTextConfig({ LINK_RESOLVER_URL: "https://ezproxy.example.edu/login?url=https://doi.org/{doi}" });
  assert.equal(proxy.template, true);
  assert.equal(fullTextUrl(REF, proxy), "https://ezproxy.example.edu/login?url=https://doi.org/10.7717/peerj.4375");
  assert.equal(fullTextUrl({ ...REF, doi: null }, proxy), null);
  assert.equal(fullTextLink(REF, proxy)?.via, "library link resolver");

  const encoded = readFullTextConfig({ LINK_RESOLVER_URL: "https://example.edu/go?u={doi_url}&id={paper_id}&pmid={pmid}&t={title}&y={year}" });
  assert.equal(
    fullTextUrl(REF, encoded),
    "https://example.edu/go?u=https%3A%2F%2Fdoi.org%2F10.7717%2Fpeerj.4375&id=0000000000000000000000000000000000004375&pmid=29456894&t=The%20state%20of%20OA%3A%20a%20large-scale%20analysis&y=2018"
  );

  // Characters that would break out of the address are encoded
  const odd = fullTextUrl({ doi: '10.1234/a"<c>&d=e#f' }, proxy);
  assert.equal(odd, "https://ezproxy.example.edu/login?url=https://doi.org/10.1234/a%22%3Cc%3E%26d%3De%23f");
});

test("a resolver setting that cannot be used is ignored with a warning, and LibKey is used", () => {
  for (const [value, reason] of [
    ["javascript:alert(1)//{doi}", /not an http or https address/],
    ["resolver.example.edu/openurl", /not an http or https address/],
    ["https://resolver.example.edu/openurl FULL_TEXT_LINK_NAME=Example", /space, quote or angle bracket/],
    ["https://example.edu/?id={isbn}", /\{isbn\}/],
  ] as const) {
    const config = readFullTextConfig({ LINK_RESOLVER_URL: value });
    assert.equal(config.mode, "libkey", value);
    assert.match(config.warnings[0], reason);
    assert.equal(fullTextUrl(REF, config), "https://libkey.io/10.7717/peerj.4375");
  }

  const noAddress = readFullTextConfig({ FULL_TEXT_LINKS: "resolver" });
  assert.equal(noAddress.mode, "libkey");
  assert.match(noAddress.warnings[0], /LINK_RESOLVER_URL is not set/);

  const misspelt = readFullTextConfig({ FULL_TEXT_LINKS: "none" });
  assert.equal(misspelt.mode, "libkey");
  assert.match(misspelt.warnings[0], /should be libkey, resolver or off/);
});

test("libkey can be asked for by name while a resolver address is set", () => {
  const config = readFullTextConfig({ FULL_TEXT_LINKS: "libkey", LINK_RESOLVER_URL: "https://resolver.example.edu/openurl" });
  assert.equal(fullTextUrl(REF, config), "https://libkey.io/10.7717/peerj.4375");
  assert.equal(config.name, "LibKey");
});

// Read with links off, so the record itself carries none: each test names its own setting
const RECORD = toPaper(paper(7));

test("the CSV's full-text column follows the setting: renamed for a resolver, left out when off", () => {
  const resolver = readFullTextConfig({ LINK_RESOLVER_URL: "https://ezproxy.example.edu/login?url=https://doi.org/{doi}" });
  assert.ok(csvColumns(true, resolver).includes("full_text_link"));
  assert.ok(!csvColumns(true, resolver).includes("full_text_libkey"));
  const [header, row] = toCsv([RECORD], true, resolver).split("\r\n");
  assert.equal(row.split(",")[header.split(",").indexOf("full_text_link")], "https://ezproxy.example.edu/login?url=https://doi.org/10.1234/example.7");

  const off = readFullTextConfig({ FULL_TEXT_LINKS: "off" });
  const [offHeader, offRow] = toCsv([RECORD], true, off).split("\r\n");
  assert.ok(!/full_text/.test(offHeader));
  assert.equal(offRow.split(",").length, offHeader.split(",").length, "every row has a cell per column");
  assert.ok(!/libkey/.test(offRow));
});

test("through the server: a resolver's link reaches the text, the view's data and the CSV", async () => {
  await withSettings({ LINK_RESOLVER_URL: "https://ezproxy.example.edu/login?url=https://doi.org/{doi}", FULL_TEXT_LINK_NAME: "Example University Library" }, async () => {
    const harness = await startHarness([{ name: "by doi", match: get("/paper/DOI:10.1234/example.7"), reply: paper(7) }]);
    try {
      const result = await harness.client.callTool({ name: "paper_get", arguments: { paper_id: "10.1234/example.7" } });
      const link = "https://ezproxy.example.edu/login?url=https://doi.org/10.1234/example.7";
      assert.ok(textOf(result).includes(`Full text through a library (Example University Library): ${link}`));
      assert.ok(!/libkey/i.test(textOf(result)));
      assert.deepEqual((result.structuredContent as { full_text: unknown }).full_text, { url: link, via: "Example University Library" });

      // The paper is in memory, so the export asks Semantic Scholar for nothing
      const exported = await harness.client.callTool({ name: "export_papers", arguments: { paper_ids: [sha(7)], format: "csv" } });
      const csv = (exported.structuredContent as { content: string }).content;
      assert.ok(csv.split("\r\n")[0].includes(",full_text_link,"));
      assert.ok(csv.includes(link));
      assert.deepEqual(harness.unmatched, []);
      assert.equal(harness.calls.length, 1);
    } finally {
      await harness.close();
    }
  });
});

test("through the server: off leaves no full-text link anywhere", async () => {
  await withSettings({ FULL_TEXT_LINKS: "off" }, async () => {
    const harness = await startHarness([{ name: "by doi", match: get("/paper/DOI:10.1234/example.7"), reply: paper(7) }]);
    try {
      const result = await harness.client.callTool({ name: "paper_get", arguments: { paper_id: "10.1234/example.7" } });
      assert.ok(!/Full text through a library/.test(textOf(result)));
      assert.equal((result.structuredContent as { full_text: unknown }).full_text, null);
    } finally {
      await harness.close();
    }
  });
});
