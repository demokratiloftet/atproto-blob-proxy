/** Public types for `atproto-blob-proxy`. */

/**
 * Options for `createBlobProxy`. All fields except `pds` have safe defaults
 * documented here; consumers only set what they need to override.
 */
export interface BlobProxyOptions {
  /**
   * Fixed PDS URL. The operator trusts this destination — no private-IP or
   * origin checks are applied. Required in v0.1.
   */
  pds: string;

  /**
   * MIME types the proxy will forward. The upstream PDS declares a MIME
   * type for each blob; anything outside this list is rejected with 415.
   *
   * Default: common raster image types. **SVG is excluded** by default
   * because served from the app's own origin it can execute inline
   * scripts. Opting SVG in should be paired with a separate media origin.
   */
  allowedContentTypes?: readonly string[];

  /** Max blob size the proxy will forward. Default 10 MB. */
  maxBlobBytes?: number;

  /**
   * Hard cap for the upstream fetch, measured until the response status
   * has been received. Stream time is not bounded by this. Default 15 s.
   */
  requestTimeoutMs?: number;

  /** Value for the `Cache-Control` response header. Default: `private, max-age=3600`. */
  cacheControl?: string;
}

export const DEFAULT_ALLOWED_CONTENT_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

export const DEFAULT_MAX_BLOB_BYTES = 10 * 1024 * 1024;
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const DEFAULT_CACHE_CONTROL = "private, max-age=3600";
