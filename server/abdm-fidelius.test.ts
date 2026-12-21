import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decryptFidelius, encryptFidelius, generateFideliusKeyMaterial } from "./abdm-fidelius.ts";
import { getDb, initDatabase } from "./db.ts";
import { deleteAbdmRuntimeState, getAbdmRuntimeState, listAbdmRuntimeStateKeys, putAbdmRuntimeState } from "./abdm-runtime-store.ts";

describe("ABDM Fidelius Curve25519 transfer crypto", () => {
  it("round-trips FHIR JSON with NHA Curve25519 key material", () => {
    const hiu = generateFideliusKeyMaterial();
    const hip = generateFideliusKeyMaterial();
    assert.equal(Buffer.from(hiu.nonce, "base64").length, 32);
    assert.equal(Buffer.from(hip.publicKey, "base64").length > 80, true);
    const plaintext = JSON.stringify({ resourceType: "Bundle", id: "fidelius-1" });
    const encrypted = encryptFidelius({
      plaintext,
      senderPrivateKey: hip.privateKey,
      requesterPublicKey: hiu.publicKey,
      senderNonce: hip.nonce,
      requesterNonce: hiu.nonce,
    });
    const decrypted = decryptFidelius({
      encryptedData: encrypted,
      requesterPrivateKey: hiu.privateKey,
      senderPublicKey: hip.publicKey,
      senderNonce: hip.nonce,
      requesterNonce: hiu.nonce,
    });
    assert.equal(decrypted, plaintext);
  });

  it("encodes Fidelius public keys as strict X.509 SubjectPublicKeyInfo DER", () => {
    const keys = generateFideliusKeyMaterial();
    const raw = Buffer.from(keys.publicKey, "base64");
    assert.equal(raw[0], 0x30);
    assert.equal(raw[1], raw.length - 2);
    assert.equal(raw[2], 0x30);
    const algLen = raw[3];
    const alg = raw.subarray(4, 4 + algLen);
    assert.equal(alg.subarray(0, 9).toString("hex"), "06072a8648ce3d0201");
    assert.equal(alg.subarray(9).toString("hex"), "060a2b060104019755010501");
    assert.equal(algLen, alg.length);
    const bitString = raw.subarray(4 + algLen);
    assert.equal(bitString[0], 0x03);
    assert.equal(bitString[1], 0x42);
    assert.equal(bitString[2], 0x00);
    assert.equal(bitString[3], 0x04);
    assert.equal(bitString.length, 68);
  });

  it("stores runtime expiry as an ISO timestamp Postgres can persist", () => {
    try {
      getDb();
    } catch {
      initDatabase();
    }
    putAbdmRuntimeState("expiry-probe", { ok: true }, 60_000);
    const row = getDb()
      .prepare("SELECT expires_at FROM abdm_runtime_state WHERE key = ?")
      .get("expiry-probe") as { expires_at: string };
    assert.match(String(row.expires_at), /^\d{4}-\d{2}-\d{2}T/);
    assert.deepEqual(getAbdmRuntimeState("expiry-probe"), { ok: true });
  });

  it("lists runtime keys by literal prefix, not SQL LIKE wildcards", () => {
    try {
      getDb();
    } catch {
      initDatabase();
    }
    putAbdmRuntimeState("hiu-pending:tx_a:0", { page: "a" }, 60_000);
    putAbdmRuntimeState("hiu-pending:txXa:0", { page: "b" }, 60_000);
    assert.deepEqual(listAbdmRuntimeStateKeys("hiu-pending:tx_a:"), ["hiu-pending:tx_a:0"]);
    deleteAbdmRuntimeState("hiu-pending:tx_a:0");
    deleteAbdmRuntimeState("hiu-pending:txXa:0");
  });
});
