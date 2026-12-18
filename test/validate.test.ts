import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDid, parseCid } from "../src/validate.ts";

test("parseDid accepts valid did:plc and did:web", () => {
  assert.equal(
    parseDid("did:plc:ww7c2thztanlp7wazqrmutam"),
    "did:plc:ww7c2thztanlp7wazqrmutam",
  );
  assert.equal(parseDid("did:web:example.org"), "did:web:example.org");
});

test("parseDid rejects malformed or missing values", () => {
  assert.equal(parseDid(null), undefined);
  assert.equal(parseDid(""), undefined);
  assert.equal(parseDid("alice.test"), undefined);
  assert.equal(parseDid("did:plc:"), undefined);
  assert.equal(parseDid("not-a-did"), undefined);
});

test("parseCid accepts valid CIDs", () => {
  // Real CID from a sandbox-seeded SVG blob.
  const cid = "bafkreibtmlrj7i2fxasvpaffbyruxammhoby65jirrduja2cysqynfv73u";
  assert.equal(parseCid(cid), cid);
});

test("parseCid rejects malformed or missing values", () => {
  assert.equal(parseCid(null), undefined);
  assert.equal(parseCid(""), undefined);
  assert.equal(parseCid("not-a-cid"), undefined);
  assert.equal(parseCid("bafk-invalid"), undefined);
});
