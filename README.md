# atproto-blob-proxy

Serves AT Protocol blobs to browsers safely, without exposing the PDS.

AT Protocol blobs are referenced in records by CID and live on the author's
PDS. The default pattern is for browsers to fetch them directly from the
PDS. That breaks for apps whose PDS is not publicly addressable (private
civic deployments) and is discouraged even for public PDSs — the protocol
spec recommends a proxy or CDN in front.

This package is a small, framework-agnostic request handler the app mounts
at its own origin. The browser talks to the app; the app talks to the PDS;
the proxy validates input, filters content types, and streams the bytes.

## Install

```sh
pnpm add github:demokratiloftet/atproto-blob-proxy#<sha>
```

## Usage

```ts
import { createBlobProxy } from "atproto-blob-proxy";

const proxy = createBlobProxy({
  pds: process.env.PDS_URL!, // e.g. https://pds.example or http://pds:3000
});

// Any Fetch-API runtime: pass a Request, get a Response.
const response = await proxy(request);
```

### Mounting on `node:http`

```ts
import { createServer } from "node:http";
import { createBlobProxy } from "atproto-blob-proxy";
import { createNodeAdapter } from "atproto-blob-proxy/node";

const proxy = createBlobProxy({ pds: process.env.PDS_URL! });
const serveBlob = createNodeAdapter(proxy);

const server = createServer(async (req, res) => {
  if (req.url?.startsWith("/api/blob")) {
    await serveBlob(req, res);
    return;
  }
  // ...other routes
});
```

Query params `did` and `cid` are read from the request URL. The proxy does
not read request bodies.

## Options

| Option                | Default                   | Notes                                                                        |
| --------------------- | ------------------------- | ---------------------------------------------------------------------------- |
| `pds`                 | **required**              | Trusted PDS URL. No private-IP checks apply.                                 |
| `allowedContentTypes` | PNG, JPEG, WEBP, GIF      | SVG is opt-in. See warning below.                                            |
| `maxBlobBytes`        | `10 * 1024 * 1024`        | Caps both the `Content-Length` check and the streamed byte count.            |
| `requestTimeoutMs`    | `15_000`                  | Upstream fetch timeout, before response headers. Stream time is not bounded. |
| `cacheControl`        | `"private, max-age=3600"` | Set to `"no-store"` for sensitive media.                                     |

## Status codes

| Code | Meaning                                                      |
| ---- | ------------------------------------------------------------ |
| 200  | Blob streamed.                                               |
| 400  | `did` or `cid` missing or malformed.                         |
| 404  | PDS 404 / 401 / 403 — blob not available.                    |
| 415  | PDS responded with a content type outside the allowlist.     |
| 502  | PDS unreachable, timeout, or size limit hit before response. |

If the size limit is breached **after** response headers have been sent,
the proxy aborts the upstream connection and ends the downstream stream;
the status cannot be rewritten mid-stream. Browsers show a broken image.
Render a placeholder on `<img>` error.

## Security notes

- **No authorisation.** Any caller who can reach `/api/blob` (or wherever
  you mount it) can request any `(did, cid)` combination the configured
  PDS can resolve. A private PDS does not make the blobs private. Wrap
  the handler in your own auth middleware if blob access is per-user.
- **SVG is excluded from the default allowlist.** SVG can contain inline
  scripts; served from your own origin it becomes a stored-XSS vector.
  Opt in only if you serve media from a separate origin.
- **Operator trusts `pds`.** No SSRF checks are applied to the configured
  URL — a Docker-internal `pds:3000` is intentional. Dynamic PDS
  resolution for federated use will add strict guards for attacker-
  influenced URLs (planned).

## Operator responsibilities

The proxy bounds the upstream fetch until headers arrive, but **does not
bound stream time**. A slow client or a slow upstream can hold a connection
open indefinitely. Mitigate at the reverse proxy / platform layer:

- **Caddy:** no additional config — Caddy enforces a default idle timeout.
- **nginx:** set `proxy_read_timeout` and `send_timeout` (e.g. `60s`) in
  front of the app process.
- **Direct `node:http`:** set `server.requestTimeout` and
  `server.headersTimeout`.

Blobs are immutable by CID, so the `cacheControl` default
(`private, max-age=3600`) is safe to extend to `public, immutable, max-age=31536000`
behind a CDN if you prefer. Browser caches honour `private` without further
work. There is no cache invalidation to orchestrate — a new upload gets a
new CID.

Monitor the `console.warn` line that fires when a content type is rejected:
a spike indicates either a client probing CIDs or an upstream uploading
unexpected types. The proxy itself emits no other logs.

## Dependencies

- `@atproto/did` — canonical DID parser
- `multiformats` — CID validation

Reinventing either for a smaller dep tree is false economy; both show up
transitively in every AT Protocol app anyway.
