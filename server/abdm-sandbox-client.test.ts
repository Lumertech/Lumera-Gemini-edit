import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, describe, it } from "node:test";
import {
  abdmHiecmBaseUrl,
  abdmSessionsUrl,
  isAbdmCallbackPath,
  readAbdmAbhaBaseUrl,
} from "./abdm-config.ts";
import {
  decryptWithAbhaPrivateKeyForTests,
  encryptWithAbhaPublicKey,
  getAbdmGatewaySession,
  hasAbdmOutboundRequestId,
  rememberAbdmOutboundRequestId,
  requestAbhaAadhaarOtp,
  resetAbdmSandboxClientForTests,
  setAbdmFetchForTests,
} from "./abdm-sandbox-client.ts";
import { getDb, initDatabase } from "./db.ts";

const ENV_KEYS = [
  "ABDM_MODE",
  "ABDM_CLIENT_ID",
  "ABDM_CLIENT_SECRET",
  "ABDM_GATEWAY_URL",
  "ABDM_ABHA_BASE_URL",
  "ABDM_X_CM_ID",
  "ABDM_HIP_ID",
  "NODE_ENV",
] as const;

function saveEnv() {
  const saved: Record<string, string | undefined> = {};
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  return saved;
}

function restoreEnv(saved: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

describe("ABDM sandbox config and HTTP client", () => {
  const saved = saveEnv();

  afterEach(() => {
    restoreEnv(saved);
    setAbdmFetchForTests(null);
    resetAbdmSandboxClientForTests();
  });

  it("derives HIE-CM session URLs from the sandbox gateway default", () => {
    process.env.ABDM_MODE = "sandbox";
    process.env.ABDM_GATEWAY_URL = "https://dev.abdm.gov.in/gateway";
    assert.equal(abdmHiecmBaseUrl(), "https://dev.abdm.gov.in/api/hiecm");
    assert.equal(abdmSessionsUrl(), "https://dev.abdm.gov.in/api/hiecm/gateway/v3/sessions");
    assert.equal(readAbdmAbhaBaseUrl(), "https://abhasbx.abdm.gov.in/abha/api/v3");
    assert.equal(isAbdmCallbackPath("/api/abdm/callback"), true);
    assert.equal(isAbdmCallbackPath("/api/abdm/callback/api/v3/hip/patient/care-context/discover"), true);
    assert.equal(isAbdmCallbackPath("/api/abdm/status"), false);
    assert.equal(isAbdmCallbackPath("/api/abdm/callback-evil"), false);
  });

  it("RSA-OAEP SHA-1 encrypts ABHA fields and round-trips with the matching private key", () => {
    process.env.NODE_ENV = "test";
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const cipher = encryptWithAbhaPublicKey("999988887777", pem);
    assert.notEqual(cipher, "999988887777");
    assert.equal(
      decryptWithAbhaPrivateKeyForTests(cipher, privateKey.export({ type: "pkcs8", format: "pem" }).toString()),
      "999988887777"
    );
  });

  it("caches the gateway session and encrypts Aadhaar before the OTP request", async () => {
    process.env.NODE_ENV = "test";
    process.env.ABDM_MODE = "sandbox";
    process.env.ABDM_CLIENT_ID = "live-client-not-placeholder";
    process.env.ABDM_CLIENT_SECRET = "live-secret-not-placeholder";
    process.env.ABDM_GATEWAY_URL = "https://dev.abdm.gov.in/gateway";
    process.env.ABDM_X_CM_ID = "sbx";

    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const publicDer = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const calls: Array<{ url: string; body?: string; headers: Record<string, string> }> = [];

    setAbdmFetchForTests(async (input, init) => {
      const url = String(input);
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, body, headers });
      if (url.endsWith("/gateway/v3/sessions")) {
        const parsed = JSON.parse(String(body || "{}")) as Record<string, unknown>;
        assert.equal(parsed.grantType, "client_credentials");
        assert.equal(parsed.clientId, "live-client-not-placeholder");
        assert.equal(headers["x-cm-id"], "sbx");
        assert.ok(headers["request-id"]);
        assert.ok(headers["timestamp"]);
        return new Response(JSON.stringify({ accessToken: "gw-token", expiresIn: 1800, tokenType: "Bearer" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/profile/public/certificate")) {
        assert.equal(headers.authorization, "Bearer gw-token");
        return new Response(
          JSON.stringify({ publicKey: publicDer, encryptionAlgorithm: "RSA/ECB/OAEPWithSHA-1AndMGF1Padding" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/enrollment/request/otp")) {
        const parsed = JSON.parse(String(body || "{}")) as Record<string, unknown>;
        assert.equal(parsed.loginHint, "aadhaar");
        assert.notEqual(parsed.loginId, "999988887777");
        assert.equal(decryptWithAbhaPrivateKeyForTests(String(parsed.loginId), privatePem), "999988887777");
        return new Response(JSON.stringify({ txnId: "txn-nha-1", message: "OTP sent" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`unexpected sandbox fetch ${url}`);
    });

    const first = await getAbdmGatewaySession();
    const second = await getAbdmGatewaySession();
    assert.equal(first.accessToken, "gw-token");
    assert.equal(second.accessToken, "gw-token");
    assert.equal(calls.filter((call) => call.url.endsWith("/gateway/v3/sessions")).length, 1);

    const otp = await requestAbhaAadhaarOtp("999988887777");
    assert.equal(otp.txnId, "txn-nha-1");
    assert.equal(calls.some((call) => call.url.endsWith("/enrollment/request/otp")), true);
  });

  it("throws when a HIE-CM call returns a non-2xx status", async () => {
    process.env.NODE_ENV = "test";
    process.env.ABDM_MODE = "sandbox";
    process.env.ABDM_CLIENT_ID = "live-client-not-placeholder";
    process.env.ABDM_CLIENT_SECRET = "live-secret-not-placeholder";
    process.env.ABDM_GATEWAY_URL = "https://dev.abdm.gov.in/gateway";
    process.env.ABDM_HIP_ID = "IN-HIP-TEST";
    setAbdmFetchForTests(async (input) => {
      const url = String(input);
      if (url.endsWith("/gateway/v3/sessions")) {
        return new Response(JSON.stringify({ accessToken: "gw-token", expiresIn: 1800 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "nope" }), { status: 500, headers: { "Content-Type": "application/json" } });
    });
    const { hipOnDiscover } = await import("./abdm-sandbox-client.ts");
    await assert.rejects(() => hipOnDiscover({ transactionId: "tx" }, "IN-HIP-TEST"), /HTTP 500/);
  });

  it("rejects private or non-https dataPushUrl targets", async () => {
    const { assertSafeAbdmPushUrl } = await import("./abdm-sandbox-client.ts");
    await assert.rejects(() => assertSafeAbdmPushUrl("http://example.com/push"), /https/);
    await assert.rejects(() => assertSafeAbdmPushUrl("https://127.0.0.1/push"), /not allowed/);
    await assert.rejects(() => assertSafeAbdmPushUrl("https://localhost/push"), /not allowed/);
  });

  it("sends the gateway bearer on a validated push and refuses redirects", async () => {
    process.env.NODE_ENV = "test";
    process.env.ABDM_MODE = "sandbox";
    process.env.ABDM_CLIENT_ID = "live-client-not-placeholder";
    process.env.ABDM_CLIENT_SECRET = "live-secret-not-placeholder";
    process.env.ABDM_GATEWAY_URL = "https://dev.abdm.gov.in/gateway";
    process.env.ABDM_HIP_ID = "IN-HIP-TEST";
    const seen: Array<{ url: string; authorization?: string; redirect?: string }> = [];
    setAbdmFetchForTests(async (input, init) => {
      const url = String(input);
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      seen.push({ url, authorization: headers.authorization, redirect: init?.redirect });
      if (url.endsWith("/gateway/v3/sessions")) {
        return new Response(JSON.stringify({ accessToken: "gw-token", expiresIn: 1800 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "https://example.com/hiu/transfer") {
        return new Response(null, { status: 302, headers: { Location: "https://127.0.0.1/steal" } });
      }
      throw new Error(`unexpected sandbox fetch ${url}`);
    });
    const { hipPushHealthInformation } = await import("./abdm-sandbox-client.ts");
    await assert.rejects(
      () => hipPushHealthInformation("https://example.com/hiu/transfer", { transactionId: "tx" }, "IN-HIP-TEST"),
      /redirect/
    );
    const push = seen.find((row) => row.url === "https://example.com/hiu/transfer");
    assert.equal(push?.authorization, "Bearer gw-token");
    assert.equal(push?.redirect, "manual");
  });

  it("keeps outbound request ids after the in-memory cache is cleared", () => {
    process.env.NODE_ENV = "test";
    try {
      getDb();
    } catch {
      initDatabase();
    }
    rememberAbdmOutboundRequestId("req-durable-1");
    resetAbdmSandboxClientForTests();
    assert.equal(hasAbdmOutboundRequestId("req-durable-1"), true);
  });
});
