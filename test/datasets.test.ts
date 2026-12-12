// The dataset tools' workings: reading signed links, file sizes, and the
// files a reader can save to do the downloading.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { earliestExpiry, fileNameOf, formatBytes, linkExpiry, nearestReleases, sizeProbe, sizesOf, totalBytes } from "../server/services/datasets.js";
import { sizeLine } from "../server/tools/datasets.js";
import type { DatasetFile, DatasetFilesOutput, DatasetUpdatesOutput } from "../server/output-types.js";
import * as view from "../ui/shared/utils/datasets.js";
import { summarize } from "../ui/shared/utils/summary.js";
import { categoryOf } from "../ui/shared/components/BrandBar.js";

const link = (path: string, query = "AWSAccessKeyId=KEY&Signature=sig&Expires=1797710917"): string => `https://ai2-s2ag.s3.amazonaws.com/${path}?${query}`;
const file = (name: string, bytes: number | null, folder = "staging/2026-12-08/tldrs"): DatasetFile => ({ name, url: link(`${folder}/${name}`), bytes });

test("a link says which file it is for and when it stops working", () => {
  const url = link("staging/2026-12-08/tldrs/20261211_085428_00016_5awne_0d1036b3.gz");
  assert.equal(fileNameOf(url), "20261211_085428_00016_5awne_0d1036b3.gz");
  assert.equal(fileNameOf("https://example.org/a/b%20c.gz"), "b c.gz");
  assert.equal(fileNameOf("not a link"), "file");
  assert.equal(linkExpiry(url)?.toISOString(), "2026-12-19T20:08:37.000Z");
  // The other way Amazon writes it: when the link was signed, and for how long
  assert.equal(linkExpiry(link("x.gz", "X-Amz-Date=20261212T140000Z&X-Amz-Expires=604800&X-Amz-Signature=s"))?.toISOString(), "2026-12-19T14:00:00.000Z");
  assert.equal(linkExpiry("https://example.org/plain.gz"), null);
  assert.equal(linkExpiry("not a link"), null);
  assert.equal(earliestExpiry([link("a.gz", "Expires=1797710917"), link("b.gz", "Expires=1797700000"), "https://example.org/c.gz"]), "2026-12-19T17:06:40.000Z");
  assert.equal(earliestExpiry(["https://example.org/c.gz"]), null);
});

test("sizes are said in decimal units, the same in the text and in the views", () => {
  const cases: [number, string][] = [
    [0, "0 bytes"], [1, "1 byte"], [999, "999 bytes"], [1000, "1 kB"], [61_600, "61.6 kB"], [621_000, "621 kB"],
    [3_230_000, "3.23 MB"], [16_076_499, "16.1 MB"], [227_524_225, "228 MB"], [999_600_000, "1 GB"], [6_660_000_000, "6.66 GB"], [28_000_000_000, "28 GB"], [1_250_000_000_000, "1.25 TB"],
  ];
  for (const [bytes, words] of cases) {
    assert.equal(formatBytes(bytes), words);
    assert.equal(view.formatBytes(bytes), words, "the view agrees with the server");
  }
});

test("a total is given only when every size is known", () => {
  assert.equal(totalBytes([file("a.gz", 100), file("b.gz", 250)]), 350);
  assert.equal(totalBytes([file("a.gz", 100), file("b.gz", null)]), null);
  assert.equal(totalBytes([]), null);
  assert.equal(sizeLine([file("a.gz", 200_000_000), file("b.gz", 300_000_000)]), "2 files, 500 MB in all");
  assert.equal(sizeLine([file("a.gz", 16_076_499)]), "1 file, 16.1 MB");
  assert.equal(sizeLine([file("a.gz", 200_000_000), file("b.gz", null), file("c.gz", null)]), "3 files; the 1 whose size could be read come to 200 MB");
  assert.equal(sizeLine([file("a.gz", null)]), "1 file (their sizes could not be read)");
  assert.equal(view.sizeSummary([file("a.gz", 200_000_000), file("b.gz", 300_000_000)]), "2 files · 500 MB");
  assert.equal(view.sizeSummary([file("a.gz", 200_000_000), file("b.gz", null)]), "2 files · 200 MB for the 1 measured");
  assert.equal(view.sizeSummary([file("a.gz", null)]), "1 file · sizes not known");
  assert.equal(view.sizeSummary([]), "0 files");
});

test("a date that is not a release is answered with the releases beside it", () => {
  const releases = ["2026-05-26", "2026-06-09", "2026-06-16"];
  assert.deepEqual(nearestReleases(releases, "2026-06-02"), { before: "2026-05-26", after: "2026-06-09" });
  assert.deepEqual(nearestReleases(releases, "2020-01-01"), { before: null, after: "2026-05-26" });
  assert.deepEqual(nearestReleases(releases, "2030-01-01"), { before: "2026-06-16", after: null });
  assert.deepEqual(view.earlierReleases(["2026-06-16", "2026-06-09", "2026-05-26"], "2026-06-16"), ["2026-06-09", "2026-05-26"]);
  assert.deepEqual(view.earlierReleases(["2026-06-16"], "2026-06-16"), []);
});

test("a file's size is read from its first byte, and a link that will not say is left unknown", async () => {
  const realFetch = globalThis.fetch;
  const real = { ...sizeProbe };
  const asked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    asked.push(url);
    assert.equal((init?.headers as Record<string, string>).Range, "bytes=0-0", "only the first byte is asked for");
    if (url.includes("refused")) return new Response("no", { status: 403 });
    if (url.includes("whole")) return new Response("all of it", { status: 200 });
    if (url.includes("broken")) throw new Error("connection reset");
    return new Response("x", { status: 206, headers: { "content-range": `bytes 0-0/${url.includes("big") ? 28_000_000_000 : 1234}` } });
  }) as typeof fetch;
  try {
    const urls = [link("a.gz"), link("big.gz"), link("refused.gz"), link("whole.gz"), link("broken.gz"), "http://example.org/not-secure.gz", "not a link"];
    assert.deepEqual(await sizesOf(urls), [1234, 28_000_000_000, null, null, null, null, null]);
    assert.equal(asked.length, 5, "a link that is not https is not asked");

    // Beyond the most files allowed, the rest are left unknown
    asked.length = 0;
    sizeProbe.maxFiles = 3;
    const many = Array.from({ length: 10 }, (_, i) => link(`f${i}.gz`));
    assert.deepEqual(await sizesOf(many), [1234, 1234, 1234, null, null, null, null, null, null, null]);
    assert.equal(asked.length, 3);

    // And none is asked once the time allowed is used up
    asked.length = 0;
    Object.assign(sizeProbe, { maxFiles: 100, budgetMs: 0 });
    assert.deepEqual(await sizesOf(many.slice(0, 4)), [null, null, null, null]);
    assert.equal(asked.length, 0);
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(sizeProbe, real);
  }
});

test("the views say a release as a date and how long the links have left", () => {
  assert.equal(view.releaseDate("2026-12-08"), "8 December 2026");
  assert.equal(view.releaseDate("2022-05-10"), "10 May 2022");
  assert.equal(view.releaseDate("latest"), "latest");
  const at = "2026-12-19T20:08:37.000Z";
  const now = Date.parse("2026-12-12T20:08:37.000Z");
  assert.deepEqual(view.expiry(at, now), { expired: false, left: "about 7 days left" });
  assert.deepEqual(view.expiry(at, Date.parse("2026-12-19T01:00:00Z")), { expired: false, left: "about 19 hours left" });
  assert.deepEqual(view.expiry(at, Date.parse("2026-12-19T19:00:00Z")), { expired: false, left: "about 1 hour left" });
  assert.deepEqual(view.expiry(at, Date.parse("2026-12-19T19:50:00Z")), { expired: false, left: "less than an hour left" });
  assert.deepEqual(view.expiry(at, Date.parse("2026-12-19T20:08:37Z")), { expired: true, left: "" });
  assert.deepEqual(view.expiry(null, now), { expired: false, left: "" });
  assert.equal(view.utcMinute(at), "2026-12-19 20:08 UTC");
});

const FILES: DatasetFilesOutput = {
  release: "2026-12-08", dataset: "tldrs", description: "Summaries.", readme: "Docs",
  files: [file("part-1.gz", 228_000_000), file("part-2.gz", 221_000_000)],
  total_bytes: 449_000_000, expires_at: "2026-12-19T20:08:37.000Z", fetched_at: "2026-12-12T20:08:37.000Z",
};

const UPDATES: DatasetUpdatesOutput = {
  dataset: "tldrs", start_release: "2026-11-24", end_release: "2026-12-08",
  steps: [
    { from_release: "2026-11-24", to_release: "2026-12-01", update_files: [file("u1.gz", 1000, "updates/a")], delete_files: [file("d1.gz", 10, "deletes/a")] },
    { from_release: "2026-12-01", to_release: "2026-12-08", update_files: [file("u2.gz", 2000, "updates/b"), file("u3.gz", 3000, "updates/b")], delete_files: [] },
  ],
  file_count: 4, total_bytes: 6010, expires_at: "2026-12-19T20:08:37.000Z", fetched_at: "2026-12-12T20:08:37.000Z",
};

test("the list of links and the download script name every file once, in order", () => {
  assert.equal(view.linkList(FILES.files), `${FILES.files[0].url}\n${FILES.files[1].url}\n`);
  assert.equal(view.linkList([]), "");

  const script = view.filesScript(FILES);
  assert.equal(script.filename, "download-tldrs-2026-12-08.sh");
  assert.ok(script.text.startsWith('#!/bin/sh\n# Semantic Scholar dataset "tldrs", release 2026-12-08.\n# 2 files, 449 MB.'), script.text.slice(0, 200));
  assert.match(script.text, /# The links stop working at 2026-12-19 20:08 UTC\./);
  const gets = script.text.split("\n").filter(line => line.startsWith("get '"));
  assert.deepEqual(gets, FILES.files.map(f => `get 'tldrs-2026-12-08/${f.name}' '${f.url}'`));
  assert.match(script.text, /echo 'Done: 2 files in tldrs-2026-12-08'\n$/);

  const updates = view.updatesScript(UPDATES);
  assert.equal(updates.filename, "download-tldrs-updates-2026-11-24-to-2026-12-08.sh");
  assert.deepEqual(updates.text.split("\n").filter(line => line.startsWith("get '")).map(line => line.split("'")[1]), [
    "tldrs-updates-2026-11-24-to-2026-12-08/01-2026-11-24-to-2026-12-01/updates/u1.gz",
    "tldrs-updates-2026-11-24-to-2026-12-08/01-2026-11-24-to-2026-12-01/deletes/d1.gz",
    "tldrs-updates-2026-11-24-to-2026-12-08/02-2026-12-01-to-2026-12-08/updates/u2.gz",
    "tldrs-updates-2026-11-24-to-2026-12-08/02-2026-12-01-to-2026-12-08/updates/u3.gz",
  ]);
  assert.match(updates.text, /# 2 steps, 4 files, 6\.01 kB\./);
  assert.deepEqual(view.allFiles(UPDATES).map(f => f.name), ["u1.gz", "d1.gz", "u2.gz", "u3.gz"]);
});

test("nothing in a name or a link can break out of the script", () => {
  assert.equal(view.safeName("tldrs"), "tldrs");
  assert.equal(view.safeName("embeddings-specter_v2"), "embeddings-specter_v2");
  assert.equal(view.safeName("../../etc/passwd"), "__.._etc_passwd", "no slash is left, so it names one folder");
  assert.equal(view.safeName("a b;rm -rf $HOME`x`"), "a_b_rm_-rf_HOME_x_");
  assert.equal(view.safeName("-rf"), "_rf");
  assert.equal(view.safeName(""), "file");
  const nasty: DatasetFilesOutput = {
    ...FILES, dataset: "x'; touch pwned; '",
    files: [{ name: "a'$(touch pwned).gz", url: "https://example.org/a.gz?sig=1'; touch pwned; echo '", bytes: 1 }],
  };
  const { text, filename } = view.filesScript(nasty);
  assert.match(filename, /^download-[A-Za-z0-9._-]+\.sh$/);
  const get = text.split("\n").find(line => line.startsWith("get '"))!;
  // The folder and file name hold nothing but safe characters; the link's quote is closed, escaped and reopened
  assert.equal(get, `get 'x_touch_pwned_-2026-12-08/a_touch_pwned_.gz' 'https://example.org/a.gz?sig=1'\\''; touch pwned; echo '\\'''`);
  // The comment lines hold the name on one line, where a shell reads nothing
  assert.ok(text.split("\n").filter(line => line.includes("touch pwned")).every(line => line.startsWith("#") || line.startsWith("get '") || line.startsWith("echo '")));
});

test("the download script fetches every file, skips what it has, and resumes a broken download", { skip: process.platform === "win32" }, async () => {
  const have = (tool: string): boolean => spawnSync("sh", ["-c", `command -v ${tool}`]).status === 0;
  if (!have("curl")) return;
  const contents: Record<string, Buffer> = {
    "/staging/part-1.gz": Buffer.from("first file ".repeat(5000)),
    "/staging/part-2.gz": Buffer.from("second file ".repeat(3000)),
  };
  const requests: { path: string; range: string | undefined }[] = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url!, "http://localhost").pathname;
    requests.push({ path, range: req.headers.range });
    const body = contents[path];
    if (!body) { res.writeHead(403).end("expired"); return; }
    const range = req.headers.range?.match(/^bytes=(\d+)-$/);
    if (range) {
      const from = Number(range[1]);
      if (from >= body.length) { res.writeHead(416, { "content-range": `bytes */${body.length}` }).end(); return; }
      res.writeHead(206, { "content-range": `bytes ${from}-${body.length - 1}/${body.length}`, "content-length": body.length - from }).end(body.subarray(from));
      return;
    }
    res.writeHead(200, { "content-length": body.length, "accept-ranges": "bytes" }).end(body);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), "s2-datasets-"));
  // Not spawnSync: that would block the server above, which runs in this process
  const run = (script: string): Promise<{ status: number | null; out: string }> => new Promise(resolve => {
    const child = spawn("sh", [script], { cwd: dir });
    let out = "";
    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { out += d; });
    child.on("close", status => resolve({ status, out }));
  });
  try {
    const data: DatasetFilesOutput = {
      ...FILES,
      files: Object.keys(contents).map(path => ({ name: path.split("/").pop()!, url: `http://127.0.0.1:${port}${path}?Signature=a%2Fb&Expires=1`, bytes: contents[path].length })),
    };
    const { filename, text } = view.filesScript(data);
    writeFileSync(join(dir, filename), text);
    // A download that broke off half-way last time
    mkdirSync(join(dir, "tldrs-2026-12-08"));
    writeFileSync(join(dir, "tldrs-2026-12-08", "part-2.gz.part"), contents["/staging/part-2.gz"].subarray(0, 10_000));

    const first = await run(filename);
    assert.equal(first.status, 0, first.out);
    assert.ok(readFileSync(join(dir, "tldrs-2026-12-08", "part-1.gz")).equals(contents["/staging/part-1.gz"]));
    assert.ok(readFileSync(join(dir, "tldrs-2026-12-08", "part-2.gz")).equals(contents["/staging/part-2.gz"]), "the half-fetched file was completed, not started again or doubled");
    assert.equal(requests.find(r => r.path.endsWith("part-2.gz"))?.range, "bytes=10000-", "it asked only for the rest");
    assert.match(first.out, /Done: 2 files in tldrs-2026-12-08/);

    // Run again: nothing is fetched
    const before = requests.length;
    const second = await run(filename);
    assert.equal(second.status, 0, second.out);
    assert.equal(requests.length, before);
    assert.match(second.out, /Have tldrs-2026-12-08\/part-1\.gz/);

    // A link that is refused stops the script and says what to do
    const dead = view.filesScript({ ...data, dataset: "gone", files: [{ name: "x.gz", url: `http://127.0.0.1:${port}/nowhere.gz`, bytes: 1 }] });
    writeFileSync(join(dir, dead.filename), dead.text);
    const third = await run(dead.filename);
    assert.equal(third.status, 1);
    assert.match(third.out, /Could not get gone-2026-12-08\/x\.gz\. Run this script again to carry on; if the links have stopped working, fetch new ones\./);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the dataset views fold to a line that says what they hold", () => {
  assert.deepEqual(categoryOf("dataset_list"), { category: "works", label: "Datasets" });
  assert.deepEqual(categoryOf("dataset_files"), { category: "works", label: "Dataset files" });
  assert.deepEqual(categoryOf("dataset_updates"), { category: "works", label: "Dataset updates" });
  const list = { release: "2026-12-08", latest: "2026-12-08", releases: ["2026-12-08", "2026-12-01"], readme: null, datasets: [{ name: "papers", description: "", readme: null }, { name: "tldrs", description: "", readme: null }] };
  assert.deepEqual(summarize("dataset_list", list, {}), { title: "Datasets: release 2026-12-08", facts: ["2 datasets", "the latest release"], alerts: [] });
  assert.deepEqual(summarize("dataset_list", { ...list, release: "2026-12-01" }, {}), { title: "Datasets: release 2026-12-01", facts: ["2 datasets"], alerts: [{ tone: "warn", text: "Not the latest" }] });
  assert.deepEqual(summarize("dataset_files", FILES, {}), { title: "Dataset files: tldrs", facts: ["release 2026-12-08", "2 files", "449 MB"], alerts: [] });
  assert.deepEqual(summarize("dataset_files", { ...FILES, files: [] }, {}), { title: "Dataset files: tldrs", facts: ["release 2026-12-08"], alerts: [{ tone: "warn", text: "No files" }] });
  assert.deepEqual(summarize("dataset_updates", UPDATES, {}), { title: "Dataset updates: tldrs", facts: ["2026-11-24 to 2026-12-08", "2 steps", "4 files, 6.01 kB"], alerts: [] });
  assert.deepEqual(summarize("dataset_updates", { ...UPDATES, steps: [], file_count: 0 }, {}), { title: "Dataset updates: tldrs", facts: ["2026-11-24 to 2026-12-08", "0 steps"], alerts: [{ tone: "warn", text: "No changes" }] });
});
