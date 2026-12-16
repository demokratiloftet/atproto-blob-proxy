/**
 * Input validation for `/api/blob?did=&cid=`. We lean on `@atproto/did` and
 * `multiformats` to parse per spec instead of hand-rolling regexes, so a
 * malformed input is caught the same way the PDS would catch it.
 */
import { isDid } from "@atproto/did";
import { CID } from "multiformats/cid";

/** Narrow a value to a syntactically valid AT Protocol DID. */
export function parseDid(value: string | null): string | undefined {
  if (!value) return undefined;
  return isDid(value) ? value : undefined;
}

/** Narrow a value to a syntactically valid CID (base32-multihash or base58). */
export function parseCid(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    return CID.parse(value).toString();
  } catch {
    return undefined;
  }
}
