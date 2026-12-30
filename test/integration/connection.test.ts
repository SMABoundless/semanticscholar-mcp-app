// What the tools say when the connection fails, or the reply cannot be read.
// Node's own messages for these are "fetch failed", "terminated" and a JSON
// parser's complaint, which tell a user nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startHarness, textOf, type Harness } from "../helpers/harness.js";

type Fetch = typeof fetch;

/** The connection fails before any reply, as Node reports it. */
const drops = (code: string): Fetch => (async () => {
  throw new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
}) as Fetch;

/** The connection closes partway through the reply. */
const cutOff: Fetch = (async () => new Response(new ReadableStream({
  start: controller => controller.enqueue(new TextEncoder().encode('{"a":[')),
  pull: controller => controller.error(new TypeError("terminated", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })),
}, { highWaterMark: 0 }), { headers: { "content-type": "application/json" } })) as Fetch;

/** A web page, with a status that says all is well. */
const page: Fetch = (async () => new Response("<html><body>Down for maintenance</body></html>", { headers: { "content-type": "text/html" } })) as Fetch;

async function withFetch(replacement: Fetch, run: (h: Harness) => Promise<void>): Promise<void> {
  const h = await startHarness([]);
  // The harness puts the real fetch back when it closes
  globalThis.fetch = replacement;
  try {
    await run(h);
  } finally {
    await h.close();
  }
}

const CASES: [string, Fetch, string][] = [
  ["a connection that cannot be made", drops("ENOTFOUND"), "Could not reach Semantic Scholar (ENOTFOUND). Check the network connection and try again."],
  ["a reply cut off partway", cutOff, "The connection to Semantic Scholar closed before the whole reply arrived. Try again shortly."],
  ["a web page in place of the reply", page, "Semantic Scholar sent a reply that could not be read. It may be down for maintenance; try again shortly."],
];

for (const [what, replacement, said] of CASES) {
  test(`${what} is explained`, () => withFetch(replacement, async ({ client }) => {
    const result = await client.callTool({ name: "paper_search", arguments: { query: "cats" } });
    assert.equal(result.isError, true);
    assert.equal(textOf(result), said);
  }));
}
