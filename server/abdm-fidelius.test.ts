import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decryptFidelius, encryptFidelius, generateFideliusKeyMaterial } from "./abdm-fidelius.ts";
import { getDb, initDatabase } from "./db.ts";
import { getAbdmRuntimeState, putAbdmRuntimeState } from "./abdm-runtime-store.ts";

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
});
