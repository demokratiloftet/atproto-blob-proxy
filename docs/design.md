# atproto-blob-proxy — design

## Goal

A small Node package that exposes an HTTP request handler for serving AT
Protocol blobs to browsers safely, without those browsers reaching the PDS
directly. Framework-agnostic (plain `Request`/`Response`), zero business
logic, single responsibility.

## Why this is a package

- **The protocol recommends it.** Per the AT Protocol blob spec, apps are
  advised to serve blobs through a proxy or CDN rather than directly from
  the PDS, both to protect the PDS and for security.
- **Private PDSs require it.** Civic deployments (e.g. our volleyball
  pilot) keep the PDS on an internal network; browsers never reach it.
- **Security is subtle enough to centralise.** Content-type confusion and
  SVG XSS are common mistakes; a reviewed package keeps apps from each
  rolling their own.

[atCDN](https://atcdn.coffeeandcode.app/) and Bluesky's CDN show the
pattern is standard; neither is an installable library.

## Non-goals

- **Not a CDN.** No persistent caching, no image transforms.
- **Not an identity resolver.** `atproto-identity` owns DID → PDS lookup.
- **Not an auth layer.** Consumers wrap the handler with their own auth
  middleware (same way they would any other endpoint).

## v0.1 scope

Static PDS only. One operator-trusted URL, no dynamic resolution. Covers
volleyball-demo's needs and anyone else running a private PDS. Dynamic
mode with SSRF hardening is a planned v0.2.

Must do:

- Validate `did` and `cid` using canonical parsers.
- Fetch `/xrpc/com.atproto.sync.getBlob` from the configured PDS.
- Enforce a MIME-type allowlist (default: `image/png`, `image/jpeg`,
  `image/webp`, `image/gif`). SVG is opt-in.
- Stream the response body; do not buffer the full blob into memory.
- Set `Content-Type`, `Content-Length` (when known), `Cache-Control`,
  `X-Content-Type-Options: nosniff`.
- Bound requests with `maxBlobBytes` (default 10 MB) and
  `requestTimeoutMs` (default 15 s).

## API (v0.1)

```ts
import { createBlobProxy } from "atproto-blob-proxy";

const proxy = createBlobProxy({
  pds: "https://pds.example", // or internal: http://pds:3000
  // Everything below has safe defaults.
  allowedContentTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
  maxBlobBytes: 10 * 1024 * 1024,
  requestTimeoutMs: 15_000,
  cacheControl: "private, max-age=3600",
});

// Returns (req: Request) => Promise<Response>. Mount it under whatever
// path the app picks. Query params `did` and `cid` are read from the URL.
```

```ts
export interface BlobProxyOptions {
  pds: string;
  allowedContentTypes?: readonly string[];
  maxBlobBytes?: number;
  requestTimeoutMs?: number;
  cacheControl?: string;
}

export function createBlobProxy(
  options: BlobProxyOptions,
): (request: Request) => Promise<Response>;
```

Node 20+. A `node:http`-to-`Request` adapter will ship as
`atproto-blob-proxy/node` so consumers do not reinvent it.

## Security notes

### Static `pds` is a trust decision

v0.1's single-URL model assumes the operator trusts the configured PDS.
No private-IP blocks apply — a Docker-internal `pds:3000` or K8s service
name is intentional. Content-type, size and timeout limits still apply.

### MIME-type allowlist

The PDS claims a MIME type; the proxy forwards it as-is but rejects
anything outside the allowlist. `X-Content-Type-Options: nosniff` prevents
the browser from guessing past a declared type.

**SVG is excluded from the default allowlist.** SVG can contain inline
scripts; served from the app's own origin it becomes a stored-XSS vector.
Opting SVG in should be paired with serving media from a separate origin.

### Error semantics mid-stream

If the response has not yet been sent, size/timeout breaches return 502.
Once the status has been written, HTTP does not allow a rewrite — the
proxy aborts the upstream connection and ends the downstream response.
The browser sees a broken image. Consumers should render a placeholder on
`<img>` error.

### Private blobs are not private

Anyone who can reach the proxy endpoint can request any CID they can
guess. A private PDS does not make the blobs private. Apps that need
per-user access control add their own middleware or wait for v0.2's
`authorize` callback.

## Status codes

| Code | Meaning                                                      |
| ---- | ------------------------------------------------------------ |
| 200  | Blob streamed.                                               |
| 400  | `did` or `cid` missing or malformed.                         |
| 404  | PDS said no (missing blob or unknown DID).                   |
| 415  | PDS responded with a content type outside the allowlist.     |
| 502  | PDS unreachable, timeout, or size limit hit before response. |

## Dependencies

```
atproto-blob-proxy
  ├── @atproto/did       — canonical DID parser
  └── multiformats       — CID validation
```

Not zero, but minimal. Reinventing DID and CID parsers for a smaller
dependency tree is false economy — both packages are already in every
AT Protocol app's dep tree via transitive pulls.

## Implementation plan

1. **v0.1** — static-`pds` MVP as described above.
2. **v0.2** — dynamic PDS resolution via a `resolvePds(did)` callback,
   SSRF-safe fetch (adopt `@atproto-labs/fetch-node` or similar),
   `authorize(request, did, cid)` callback for per-user access control.
3. **v0.3** — observability hooks, operator guide.

v0.2 and v0.3 are placeholders in the roadmap; we design them when a real
consumer asks.

## Example: volleyball-demo

After v0.1, volleyball-demo's `server/routes/blob.ts` collapses to:

```ts
import { createBlobProxy } from "atproto-blob-proxy";
export const blobProxy = createBlobProxy({ pds: process.env.PDS_URL! });
```

The existing auth-gate in `server/app.ts` continues to protect the
endpoint; the proxy does one job well.
