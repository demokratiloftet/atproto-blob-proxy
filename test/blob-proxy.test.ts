import { test } from "node:test";
import assert from "node:assert/strict";
import { createBlobProxy } from "../src/index.ts";

const DID = "did:plc:ww7c2thztanlp7wazqrmutam";
const CID = "bafkreibtmlrj7i2fxasvpaffbyruxammhoby65jirrduja2cysqynfv73u";
const PDS = "https://pds.example";

/**
 * Minimal wrapper that stubs `globalThis.fetch` for the test body and
 * restores it after. Each test takes a `t` so we can rely on node:test's
 * `t.after` for cleanup.
 */
function withFetch(
  t: { after: (fn: () => void) => void },
  impl: (
    input: URL | string | Request,
    init?: RequestInit,
  ) => Promise<Response>,
) {
  const original = globalThis.fetch;
  globalThis.fetch = impl as typeof globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
}

function pngResponse(body: Uint8Array, size?: number): Response {
  const headers: Record<string, string> = { "content-type": "image/png" };
  if (size !== undefined) headers["content-length"] = String(size);
  return new Response(body, { status: 200, headers });
}

function proxyRequest(did = DID, cid = CID): Request {
  const url = new URL("http://app.example/api/blob");
  url.searchParams.set("did", did);
  url.searchParams.set("cid", cid);
  return new Request(url);
}

test("streams PNG from PDS when did/cid/content-type are all valid", async (t) => {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  withFetch(t, async () => pngResponse(bytes, bytes.byteLength));

  const proxy = createBlobProxy({ pds: PDS });
  const res = await proxy(proxyRequest());

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("content-length"), "8");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const returned = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual(Array.from(returned), Array.from(bytes));
});

test("rejects missing did with 400", async (t) => {
  withFetch(
    t,
    async () => new Response("should not be called", { status: 200 }),
  );
  const proxy = createBlobProxy({ pds: PDS });
  const url = new URL("http://app.example/api/blob");
  url.searchParams.set("cid", CID);
  const res = await proxy(new Request(url));
  assert.equal(res.status, 400);
});

test("rejects malformed did with 400", async (t) => {
  withFetch(
    t,
    async () => new Response("should not be called", { status: 200 }),
  );
  const proxy = createBlobProxy({ pds: PDS });
  const res = await proxy(proxyRequest("alice.test", CID));
  assert.equal(res.status, 400);
});

test("rejects malformed cid with 400", async (t) => {
  withFetch(
    t,
    async () => new Response("should not be called", { status: 200 }),
  );
  const proxy = createBlobProxy({ pds: PDS });
  const res = await proxy(proxyRequest(DID, "not-a-cid"));
  assert.equal(res.status, 400);
});

test("maps PDS 404 and auth errors to 404", async (t) => {
  withFetch(t, async () => new Response("nope", { status: 404 }));
  const proxy = createBlobProxy({ pds: PDS });
  const res = await proxy(proxyRequest());
  assert.equal(res.status, 404);
});

test("maps PDS 5xx / fetch failure to 502", async (t) => {
  withFetch(t, async () => {
    throw new Error("network down");
  });
  const proxy = createBlobProxy({ pds: PDS });
  const res = await proxy(proxyRequest());
  assert.equal(res.status, 502);
});

test("rejects disallowed content types with 415 (SVG is opt-in)", async (t) => {
  withFetch(
    t,
    async () =>
      new Response(new Uint8Array([60, 115]), {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      }),
  );
  const proxy = createBlobProxy({ pds: PDS });
  const res = await proxy(proxyRequest());
  assert.equal(res.status, 415);
});

test("allows SVG when caller opts in", async (t) => {
  const bytes = new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg"/>',
  );
  withFetch(
    t,
    async () =>
      new Response(bytes, {
        status: 200,
        headers: {
          "content-type": "image/svg+xml",
          "content-length": String(bytes.byteLength),
        },
      }),
  );
  const proxy = createBlobProxy({
    pds: PDS,
    allowedContentTypes: ["image/png", "image/svg+xml"],
  });
  const res = await proxy(proxyRequest());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/svg+xml");
});

test("rejects upfront when Content-Length exceeds maxBlobBytes", async (t) => {
  withFetch(
    t,
    async () =>
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          "content-type": "image/png",
          "content-length": String(999_999_999),
        },
      }),
  );
  const proxy = createBlobProxy({ pds: PDS, maxBlobBytes: 1024 });
  const res = await proxy(proxyRequest());
  assert.equal(res.status, 502);
});

test("aborts mid-stream when size exceeds limit", async (t) => {
  // Response omits Content-Length; proxy must detect overrun while streaming.
  const limit = 16;
  const chunks = [new Uint8Array(10), new Uint8Array(20)];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
  withFetch(
    t,
    async () =>
      new Response(body, {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
  );

  const proxy = createBlobProxy({ pds: PDS, maxBlobBytes: limit });
  const res = await proxy(proxyRequest());
  // Status was already written as 200 before overrun is detected during stream.
  assert.equal(res.status, 200);
  // Reading the body should fail because our wrapper errored the stream.
  await assert.rejects(res.arrayBuffer());
});

test("sends the fetch to /xrpc/com.atproto.sync.getBlob on the configured pds", async (t) => {
  let capturedUrl: URL | undefined;
  withFetch(t, async (input) => {
    capturedUrl = new URL(input instanceof Request ? input.url : String(input));
    return pngResponse(new Uint8Array([1]), 1);
  });

  const proxy = createBlobProxy({ pds: PDS });
  await proxy(proxyRequest());

  assert.ok(capturedUrl);
  assert.equal(capturedUrl!.origin, "https://pds.example");
  assert.equal(capturedUrl!.pathname, "/xrpc/com.atproto.sync.getBlob");
  assert.equal(capturedUrl!.searchParams.get("did"), DID);
  assert.equal(capturedUrl!.searchParams.get("cid"), CID);
});
