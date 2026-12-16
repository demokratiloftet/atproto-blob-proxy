/**
 * Public API for `atproto-blob-proxy`. The primary export is `createBlobProxy`;
 * the `/node` subpath offers a `node:http` → Fetch adapter for consumers that
 * mount the handler on Node's built-in server.
 *
 * Consumers that already live in a Fetch-API runtime (Deno, Bun, Cloudflare
 * Workers, Hono, Fastify-with-adapter) import only from the root.
 */

export { createBlobProxy } from "./blob-proxy.ts";
export type { BlobProxyHandler } from "./blob-proxy.ts";

export type { BlobProxyOptions } from "./types.ts";
export {
  DEFAULT_ALLOWED_CONTENT_TYPES,
  DEFAULT_MAX_BLOB_BYTES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_CACHE_CONTROL,
} from "./types.ts";
