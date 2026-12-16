/**
 * `node:http`-to-Fetch adapter. Node's core http server speaks
 * `IncomingMessage` / `ServerResponse`; our handler speaks Fetch API's
 * `Request` / `Response`. This file is a thin bridge so Node consumers do
 * not each reinvent it.
 *
 * Mount:
 *   import { createBlobProxy, mountOnNode } from "atproto-blob-proxy";
 *   import { createNodeAdapter } from "atproto-blob-proxy/node";
 *   const adapter = createNodeAdapter(createBlobProxy({ pds: … }));
 *   server.on("request", async (req, res) => {
 *     if (req.url?.startsWith("/api/blob")) return adapter(req, res);
 *     // ...other routes
 *   });
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { BlobProxyHandler } from "./blob-proxy.ts";

export type NodeAdapter = (
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<void>;

export function createNodeAdapter(handler: BlobProxyHandler): NodeAdapter {
  return async (req, res) => {
    const request = nodeRequestToFetch(req);
    const response = await handler(request);
    await writeFetchResponseToNode(response, res);
  };
}

function nodeRequestToFetch(req: IncomingMessage): Request {
  // Reconstruct a full URL from the socket; host header may be present but
  // we fall back to localhost for safety.
  const host = req.headers.host ?? "localhost";
  const protocol =
    (req.socket as unknown as { encrypted?: boolean }).encrypted === true
      ? "https"
      : "http";
  const url = new URL(req.url ?? "/", `${protocol}://${host}`);

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }
  // GET/HEAD never carry a body — v0.1 only ever sees GET anyway, but be
  // explicit so the adapter does not accidentally try to read an empty
  // stream and hang.
  return new Request(url, { method: req.method ?? "GET", headers });
}

async function writeFetchResponseToNode(
  response: Response,
  res: ServerResponse,
): Promise<void> {
  const headers: Record<string, string> = {};
  for (const [key, value] of response.headers) headers[key] = value;
  res.writeHead(response.status, headers);

  if (response.body === null) {
    res.end();
    return;
  }

  const reader = response.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!res.write(value)) {
        await new Promise<void>((resolve) => res.once("drain", resolve));
      }
    }
  } finally {
    res.end();
  }
}
