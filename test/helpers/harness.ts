// A real MCP client connected to the real server in memory, with the network replaced.
//
// Every request the server makes goes through `globalThis.fetch`, so swapping
// that for a table of canned replies exercises the whole path a host uses:
// tool lookup, input validation, the handler, formatting and the result shape.
// Nothing here touches the network.
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../../server/create-server.js";
import { throttle } from "../../server/services/s2-client.js";
import { clearStore } from "../../server/services/store.js";
import { clearBulkBatch } from "../../server/tools/papers.js";
import { clearCitationHeaders } from "../../server/tools/citations.js";
import { referenceCheck } from "../../server/tools/references.js";
import { clearVectors } from "../../server/tools/clusters.js";
import { clearDatasetCache } from "../../server/tools/datasets.js";
import { clearSnowball, snowballBudget } from "../../server/tools/snowball.js";

export interface Call {
  method: string;
  url: URL;
  /** Parsed JSON body of a POST; undefined otherwise */
  body?: Record<string, unknown>;
  headers: Record<string, string>;
}

export interface Route {
  /** Describes the route in failure messages */
  name: string;
  match: (call: Call) => boolean;
  /** The JSON to reply with, or a function of the request */
  reply: unknown | ((call: Call) => unknown);
  /** A status, or one per time the route is used (the last repeats) */
  status?: number | number[];
  /** Headers of the reply, or a function of the request */
  headers?: Record<string, string> | ((call: Call) => Record<string, string>);
}

export interface Harness {
  client: Client;
  /** Every request the server made, in order */
  calls: Call[];
  /** Requests no route matched. A test should end with none. */
  unmatched: Call[];
  close: () => Promise<void>;
}

/** Starts a server and client, with `fetch` answering from `routes` (first match wins). */
export async function startHarness(routes: Route[]): Promise<Harness> {
  const calls: Call[] = [];
  const unmatched: Call[] = [];
  const used = new Map<Route, number>();
  const realFetch = globalThis.fetch;
  const realThrottle = { ...throttle };
  const realBudget = referenceCheck.budgetMs;
  const realSnowball = snowballBudget.ms;
  // No waiting between requests or before a retry
  Object.assign(throttle, { spacingMs: 0, backoffMs: 0 });
  clearStore();
  clearBulkBatch();
  clearCitationHeaders();
  clearVectors();
  clearDatasetCache();
  clearSnowball();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    const call: Call = { method: init?.method ?? "GET", url, body, headers: (init?.headers ?? {}) as Record<string, string> };
    calls.push(call);
    const route = routes.find(r => r.match(call));
    if (!route) {
      unmatched.push(call);
      return new Response(JSON.stringify({ error: "no canned reply for this request" }), { status: 599 });
    }
    const n = used.get(route) ?? 0;
    used.set(route, n + 1);
    const status = Array.isArray(route.status) ? route.status[Math.min(n, route.status.length - 1)] : route.status ?? 200;
    const payload = typeof route.reply === "function" ? (route.reply as (c: Call) => unknown)(call) : route.reply;
    return new Response(typeof payload === "string" ? payload : JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json", ...(typeof route.headers === "function" ? route.headers(call) : route.headers) },
    });
  }) as typeof fetch;

  const server = createServer();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  return {
    client,
    calls,
    unmatched,
    close: async () => {
      await client.close();
      await server.close();
      globalThis.fetch = realFetch;
      Object.assign(throttle, realThrottle);
      referenceCheck.budgetMs = realBudget;
      snowballBudget.ms = realSnowball;
    },
  };
}

/** The text of a tool result. */
export function textOf(result: { content?: unknown }): string {
  const content = (result.content ?? []) as { type: string; text?: string }[];
  return content.filter(c => c.type === "text").map(c => c.text ?? "").join("\n");
}

type Params = Record<string, string | RegExp | null>;

const paramsMatch = (url: URL, params: Params): boolean =>
  Object.entries(params).every(([key, want]) => {
    const have = url.searchParams.get(key);
    if (want === null) return have === null;
    return have != null && (typeof want === "string" ? have === want : want.test(have));
  });

const API = "api.semanticscholar.org";

/** Matches a GET to the Academic Graph API. A parameter given as null must be absent. */
export function get(path: string, params: Params = {}): Route["match"] {
  return call => call.method === "GET" && call.url.hostname === API && call.url.pathname === `/graph/v1${path}` && paramsMatch(call.url, params);
}

/** Matches a POST to the Academic Graph API whose body passes `test`. */
export function post(path: string, test: (body: Record<string, unknown>) => boolean = () => true): Route["match"] {
  return call => call.method === "POST" && call.url.hostname === API && call.url.pathname === `/graph/v1${path}` && test(call.body ?? {});
}

/** Matches a request to the Recommendations API. */
export function rec(method: "GET" | "POST", path: string, params: Params = {}): Route["match"] {
  return call => call.method === method && call.url.hostname === API && call.url.pathname === `/recommendations/v1${path}` && paramsMatch(call.url, params);
}

/** Matches a GET to the Datasets API. */
export function ds(path: string): Route["match"] {
  return call => call.method === "GET" && call.url.hostname === API && call.url.pathname === `/datasets/v1${path}`;
}

/** Where the dataset files are kept. A request there asks for a file's first byte, to learn its size. */
export const FILE_HOST = "ai2-s2ag.s3.amazonaws.com";

/** A signed link to a dataset file, as the Datasets API gives them. */
export const fileLink = (path: string, expires = 1797710917): string =>
  `https://${FILE_HOST}/${path}?AWSAccessKeyId=MADEUPKEY&Signature=made-up&x-amz-security-token=made-up-token&Expires=${expires}`;

/** Answers the request for a file's first byte: every file is as many bytes long as `size` says for its path. */
export function fileSizes(size: (path: string) => number): Route {
  return {
    name: "file sizes",
    match: call => call.url.hostname === FILE_HOST && call.headers.Range === "bytes=0-0",
    status: 206,
    reply: "x",
    headers: call => ({ "content-type": "application/octet-stream", "content-range": `bytes 0-0/${size(call.url.pathname)}` }),
  };
}

/** A 40-character paper ID that ends in the number given. */
export const sha = (n: number): string => String(n).padStart(40, "0");

/** A paper as Semantic Scholar returns it. */
export function paper(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    paperId: sha(n),
    corpusId: 1000 + n,
    externalIds: { DOI: `10.1234/example.${n}`, ArXiv: `2101.0000${n}`, PubMed: String(3000000 + n), CorpusId: 1000 + n },
    url: `https://www.semanticscholar.org/paper/${sha(n)}`,
    title: `Example paper ${n}`,
    abstract: `An abstract about topic ${n}.`,
    venue: "Journal of Examples",
    publicationVenue: { name: "Journal of Examples", type: "journal" },
    year: 2020 + (n % 5),
    publicationDate: `${2020 + (n % 5)}-01-15`,
    publicationTypes: ["JournalArticle"],
    journal: { name: "Journal of Examples", volume: "12", pages: "10-20" },
    authors: [{ authorId: String(500 + n), name: `Ada Example${n}` }, { authorId: null, name: "Ben Sample" }],
    citationCount: n * 10,
    influentialCitationCount: n,
    referenceCount: 30,
    isOpenAccess: true,
    openAccessPdf: { url: `https://example.org/${n}.pdf`, status: "GOLD", license: "CCBY" },
    fieldsOfStudy: ["Computer Science"],
    tldr: { model: "tldr@v2.0.0", text: `Paper ${n} in one sentence.` },
    ...overrides,
  };
}

/** An author profile as Semantic Scholar returns it. */
export function author(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    authorId: String(500 + n),
    externalIds: { ORCID: `0000-0000-0000-000${n}` },
    url: `https://www.semanticscholar.org/author/${500 + n}`,
    name: `Ada Example${n}`,
    affiliations: ["University of Examples"],
    homepage: null,
    paperCount: 40 + n,
    citationCount: 900 + n,
    hIndex: 12 + n,
    ...overrides,
  };
}
