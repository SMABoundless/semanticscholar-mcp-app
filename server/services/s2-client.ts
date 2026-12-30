import { REQUEST_SPACING_MS, REQUEST_TIMEOUT_MS } from "../constants.js";

/** A response from Semantic Scholar with a status outside 200-299. */
export class S2Error extends Error {
  constructor(
    public readonly status: number,
    /** Semantic Scholar's own words, when it gave any */
    public readonly detail: string
  ) {
    super(`Semantic Scholar API error (${status}): ${detail}`);
    this.name = "S2Error";
  }
}

/** The connection failed before a whole reply arrived; the message is ready to show. */
export class ConnectionError extends Error {}

/**
 * Explains a failed connection. Node's own message is only "fetch failed" or,
 * once a reply has begun, "terminated"; the cause may hold a code such as
 * ENOTFOUND. A timeout is passed on as it is, since errorMessage explains it.
 */
function explain(e: unknown, replyBegun: boolean): unknown {
  if (e instanceof Error && e.name === "TimeoutError") return e;
  if (replyBegun) return new ConnectionError(`The connection to Semantic Scholar closed before the whole reply arrived. Try again shortly.`, { cause: e });
  const code = e instanceof Error ? (e.cause as { code?: unknown } | undefined)?.code : undefined;
  return new ConnectionError(`Could not reach Semantic Scholar${typeof code === "string" ? ` (${code})` : ""}. Check the network connection and try again.`, { cause: e });
}

/**
 * Pacing and retries. A key allows one request a second, so requests are sent
 * one at a time, spaced apart; a refusal for going too fast, or a server
 * error, is tried again after a growing wait. The tests set both waits to 0.
 */
export const throttle = { spacingMs: REQUEST_SPACING_MS, retries: 3, backoffMs: 1500, maxWaitMs: 20_000 };

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

const sleep = (ms: number): Promise<void> => (ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve());

// Requests queue behind one another, so two tools called together cannot both go at once
let queue: Promise<void> = Promise.resolve();
let lastSent = 0;

function takeTurn(): Promise<void> {
  const turn = queue.then(async () => {
    await sleep(lastSent + throttle.spacingMs - Date.now());
    lastSent = Date.now();
  });
  queue = turn.catch(() => undefined);
  return turn;
}

/** How long to wait before trying again: what the server asks for, or a doubling wait. */
export function retryWait(attempt: number, retryAfter: string | null): number {
  const asked = Number(retryAfter);
  const wait = retryAfter && Number.isFinite(asked) && asked >= 0 ? asked * 1000 : throttle.backoffMs * 2 ** attempt;
  return Math.min(wait, throttle.maxWaitMs);
}

export function apiKey(): string | undefined {
  return process.env.SEMANTICSCHOLAR_API_KEY?.trim() || process.env.S2_API_KEY?.trim() || undefined;
}

type ParamValue = string | number | boolean | undefined | null;

export interface S2Request {
  base: string;
  path: string;
  method?: "GET" | "POST";
  params?: Record<string, ParamValue>;
  body?: unknown;
}

export async function s2Request<T>({ base, path, method = "GET", params, body }: S2Request): Promise<T> {
  const url = new URL(`${base}${path}`);
  for (const [name, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null || value === "" || value === false) continue;
    // true is a flag: the parameter is sent with no value, which is how Semantic Scholar's flags are written
    url.searchParams.set(name, value === true ? "" : String(value));
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = apiKey();
  if (key) headers["x-api-key"] = key;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  for (let attempt = 0; ; attempt++) {
    await takeTurn();
    const resp = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch((e: unknown) => { throw explain(e, false); });
    if (RETRY_STATUS.has(resp.status) && attempt < throttle.retries) {
      await resp.body?.cancel();
      await sleep(retryWait(attempt, resp.headers.get("retry-after")));
      continue;
    }
    const text = await resp.text().catch((e: unknown) => { throw explain(e, true); });
    let data: unknown = null;
    try {
      data = JSON.parse(text);
    } catch {
      // Not JSON: an HTML error page, handled below
    }
    if (!resp.ok) {
      const said = data && typeof data === "object" ? (data as { message?: unknown; error?: unknown }) : {};
      const detail = [said.message, said.error].find((v): v is string => typeof v === "string" && v.length > 0);
      throw new S2Error(resp.status, detail ?? (text ? (text.length > 300 ? `${text.slice(0, 300)}…` : text) : resp.statusText));
    }
    if (data === null) throw new S2Error(resp.status, "The reply was not JSON.");
    return data as T;
  }
}

/** What to tell the user when a request failed. `what` names the thing asked for, e.g. "paper DOI:10.1/x". */
export function errorMessage(e: unknown, what?: string): string {
  if (e instanceof S2Error) {
    // A page in place of the JSON, with a status that says all is well
    if (e.status < 300) return "Semantic Scholar sent a reply that could not be read. It may be down for maintenance; try again shortly.";
    if (e.status === 404) return `Semantic Scholar has no ${what ?? "record for that ID"}. Check the ID, or look the paper up by title with paper_match.`;
    if (e.status === 429) {
      return apiKey()
        ? "Semantic Scholar is refusing requests for going too fast, even after waiting. Try again in a minute."
        : "Semantic Scholar is refusing requests: without an API key every user shares one allowance. Try again shortly, or set SEMANTICSCHOLAR_API_KEY (free at https://www.semanticscholar.org/product/api).";
    }
    if (e.status === 401 || e.status === 403) {
      return `Semantic Scholar refused the request (HTTP ${e.status}). ${apiKey() ? "Check that SEMANTICSCHOLAR_API_KEY is a working key." : "This may need an API key: set SEMANTICSCHOLAR_API_KEY."}`;
    }
    if (e.status >= 500) return `Semantic Scholar is not answering at the moment (HTTP ${e.status}). Try again shortly.`;
    return `Semantic Scholar could not use this request (HTTP ${e.status}): ${e.detail}`;
  }
  if (e instanceof ConnectionError) return e.message;
  if (e instanceof Error && e.name === "TimeoutError") {
    return `Semantic Scholar did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds. Try again shortly.`;
  }
  return `Error: ${e instanceof Error ? e.message : String(e)}`;
}

/**
 * An ID as it goes in an address. A DOI's colon and slashes are left as they
 * are, which is how Semantic Scholar's own examples write them; anything that
 * would end the path, such as ? or #, is encoded.
 */
export function idPath(id: string): string {
  return encodeURIComponent(id).replace(/%3A/gi, ":").replace(/%2F/gi, "/");
}

const PREFIXES: Record<string, string> = {
  doi: "DOI", arxiv: "ARXIV", pmid: "PMID", pmcid: "PMCID", mag: "MAG", acl: "ACL", corpusid: "CorpusId", url: "URL",
};

/**
 * A paper ID in the form Semantic Scholar takes. People paste identifiers in
 * many shapes, so a bare DOI, a doi.org or arxiv.org address, a
 * semanticscholar.org page and a prefix in the wrong case are all put right.
 */
export function normalizePaperId(raw: string): string {
  const id = raw.trim();
  const s2Page = id.match(/semanticscholar\.org\/paper\/(?:[^/]+\/)?([0-9a-f]{40})\b/i);
  if (s2Page) return s2Page[1].toLowerCase();
  const doiUrl = id.match(/^https?:\/\/(?:dx\.)?doi\.org\/(10\..+)$/i);
  if (doiUrl) return `DOI:${doiUrl[1]}`;
  const arxivUrl = id.match(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\/([^?#]+?)(?:v\d+)?(?:\.pdf)?$/i);
  if (arxivUrl) return `ARXIV:${arxivUrl[1]}`;
  const pubmedUrl = id.match(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?$/i);
  if (pubmedUrl) return `PMID:${pubmedUrl[1]}`;
  const pmcUrl = id.match(/^https?:\/\/(?:www\.ncbi\.nlm\.nih\.gov\/pmc|pmc\.ncbi\.nlm\.nih\.gov)\/articles\/PMC(\d+)\/?$/i);
  if (pmcUrl) return `PMCID:${pmcUrl[1]}`;
  if (/^10\.\d{4,9}\/\S+$/.test(id)) return `DOI:${id}`;
  // Semantic Scholar takes a PubMed Central ID as its number, without the "PMC"
  if (/^PMC\d+$/i.test(id)) return `PMCID:${id.slice(3)}`;
  if (/^[0-9a-f]{40}$/i.test(id)) return id.toLowerCase();
  const prefixed = id.match(/^([A-Za-z]+):\s*(.+)$/);
  if (prefixed && PREFIXES[prefixed[1].toLowerCase()]) {
    const prefix = PREFIXES[prefixed[1].toLowerCase()];
    return `${prefix}:${prefix === "PMCID" ? prefixed[2].replace(/^PMC/i, "") : prefixed[2]}`;
  }
  return id;
}

/**
 * Whether a failed request for several records at once failed only because
 * none of the IDs was known. Semantic Scholar answers null for an unknown ID
 * among known ones, but refuses the whole request (HTTP 400, "No valid paper
 * ids given") when every ID is unknown.
 */
export function noneValid(e: unknown): boolean {
  return e instanceof S2Error && e.status === 400 && /no valid \w+ ids/i.test(e.message);
}
