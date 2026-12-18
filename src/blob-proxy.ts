/**
 * [IMPORTANT] createBlobProxy — static-pds blob proxy for AT Protocol.
 * Validates (did, cid) from the request URL, calls the PDS's
 * com.atproto.sync.getBlob, enforces a MIME allowlist + size/timeout
 * bounds, and streams bytes back. No business logic, no auth — the
 * consumer wraps this handler with its own middleware.
 *
 * See docs/design.md for the full rationale, including why we do not apply
 * SSRF guards when `pds` is operator-pinned, and why SVG is excluded from
 * the default allowlist.
 */
import { parseDid, parseCid } from "./validate.ts";
import {
  DEFAULT_ALLOWED_CONTENT_TYPES,
  DEFAULT_CACHE_CONTROL,
  DEFAULT_MAX_BLOB_BYTES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  type BlobProxyOptions,
} from "./types.ts";

export type BlobProxyHandler = (request: Request) => Promise<Response>;

/**
 * Build an HTTP request handler that serves AT Protocol blobs from one
 * trusted PDS. Returns a web-standard `(Request) => Promise<Response>`
 * suitable for any runtime with Fetch API; the `atproto-blob-proxy/node`
 * subpath wraps this for `node:http`.
 */
export function createBlobProxy(options: BlobProxyOptions): BlobProxyHandler {
  const pds = assertValidPdsUrl(options.pds);
  const allowed = new Set(
    options.allowedContentTypes ?? DEFAULT_ALLOWED_CONTENT_TYPES,
  );
  const maxBytes = options.maxBlobBytes ?? DEFAULT_MAX_BLOB_BYTES;
  const timeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const cacheControl = options.cacheControl ?? DEFAULT_CACHE_CONTROL;

  return async (request) => {
    const url = parseRequestUrl(request);
    if (!url) return jsonError(400, "Invalid request URL");

    const did = parseDid(url.searchParams.get("did"));
    const cid = parseCid(url.searchParams.get("cid"));
    if (!did || !cid) return jsonError(400, "Missing or malformed did/cid");

    const upstream = new URL("/xrpc/com.atproto.sync.getBlob", pds.toString());
    upstream.searchParams.set("did", did);
    upstream.searchParams.set("cid", cid);

    let response: Response;
    try {
      response = await fetch(upstream, {
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
    } catch {
      return jsonError(502, "Could not reach the PDS");
    }

    if (!response.ok) {
      // Map the PDS status: not-found and unauthorized both show as 404 to
      // the caller (the caller does not get to learn which it was from the
      // outside). Anything else is treated as an upstream failure.
      if (
        response.status === 404 ||
        response.status === 401 ||
        response.status === 403
      ) {
        return jsonError(404, "Blob not found");
      }
      return jsonError(502, "Upstream PDS error");
    }

    const contentType = (response.headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    if (!allowed.has(contentType)) {
      // Do not echo the rejected contentType — that leaks metadata about
      // what the user has stored (e.g. "has a PDF") to any client that
      // probes a CID. Log server-side for operator debugging.
      console.warn(
        `blob-proxy: rejected content type ${JSON.stringify(contentType)}`,
      );
      return jsonError(415, "Content type not allowed");
    }

    const contentLength = parseContentLength(
      response.headers.get("content-length"),
    );
    if (contentLength !== undefined && contentLength > maxBytes) {
      return jsonError(502, "Blob exceeds size limit");
    }

    const body = response.body;
    if (!body) return jsonError(502, "Upstream returned no body");

    const guarded = guardBodyBySize(body, maxBytes);
    const headers = new Headers({
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    });
    if (contentLength !== undefined) {
      headers.set("Content-Length", String(contentLength));
    }
    return new Response(guarded, { status: 200, headers });
  };
}

function assertValidPdsUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid pds URL: ${raw}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`pds URL must be http(s): ${raw}`);
  }
  return parsed;
}

function parseRequestUrl(request: Request): URL | undefined {
  try {
    return new URL(request.url);
  } catch {
    return undefined;
  }
}

function parseContentLength(value: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/**
 * Wraps a body stream so that it fails fast if cumulative byte count
 * exceeds `maxBytes`. The underlying request is cancelled on overrun; the
 * downstream response ends truncated — HTTP does not allow a status
 * rewrite once headers are sent, so the client sees a broken image. This
 * asymmetry is intentional and documented in the design notes.
 */
function guardBodyBySize(
  source: ReadableStream<Uint8Array>,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  let seen = 0;
  const reader = source.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        seen += value.byteLength;
        if (seen > maxBytes) {
          await reader.cancel("blob size limit exceeded");
          controller.error(new Error("blob size limit exceeded"));
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
