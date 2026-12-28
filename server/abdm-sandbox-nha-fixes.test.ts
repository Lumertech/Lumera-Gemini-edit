import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createApiRouter } from "./api.ts";
import { signAbdmCallback } from "./abdm-hmac.ts";
import { NHA_SANDBOX_NOTICE } from "./abdm-internal.ts";
import {
  hipGenerateLinkToken,
  hipLinkCareContext,
  normalizeHipGenerateLinkTokenBody,
  normalizeHipLinkCareContextBody,
  resetAbdmSandboxClientForTests,
  setAbdmFetchForTests,
} from "./abdm-sandbox-client.ts";
import { getDb, initDatabase } from "./db.ts";
import { hashPassword } from "./password.ts";
import { jsonRequest, startTestServer } from "./test-http.ts";

const GATEWAY_HMAC_SECRET = "test-abdm-nha-fixes-hmac";
const SHARE_ALIAS = "/api/abdm/callback/api/hiecm/patient-share/v3/share";
const SHARE_ALIAS_SHORT = "/api/abdm/callback/hiecm/patient-share/v3/share";
const SHARE_LEGACY = "/api/abdm/callback/api/v3/hip/patient/share";
const DISCOVER = "/api/abdm/callback/api/v3/hip/patient/care-context/discover";
const PURPOSE_REF_URI = "http://terminology.hl7.org/ValueSet/v3-PurposeOfUse";

describe("NHA sandbox live-test fixes", () => {
  let port = 0;
  let close: (() => Promise<void>) | undefined;
  const previousSecret = process.env.ABDM_CALLBACK_SECRET;
  const previousMode = process.env.ABDM_MODE;
  const previousNode = process.env.NODE_ENV;
  const previousClient = process.env.ABDM_CLIENT_ID;
  const previousClientSecret = process.env.ABDM_CLIENT_SECRET;
  const previousGateway = process.env.ABDM_GATEWAY_URL;
  const previousHip = process.env.ABDM_HIP_ID;
  const previousHiu = process.env.ABDM_HIU_ID;

  before(async () => {
    if (!process.env.JWT_SECRET) process.env.JWT_SECRET = "test-jwt-secret-abdm-nha-fixes";
    process.env.ABDM_MODE = "stub";
    process.env.ABDM_CALLBACK_SECRET = GATEWAY_HMAC_SECRET;
    try {
      getDb();
    } catch {
      initDatabase();
    }
    const server = await startTestServer((app) => {
      app.use("/api", createApiRouter());
    });
    port = server.port;
    close = server.close;
  });

  after(async () => {
    if (previousSecret === undefined) delete process.env.ABDM_CALLBACK_SECRET;
    else process.env.ABDM_CALLBACK_SECRET = previousSecret;
    if (previousMode === undefined) delete process.env.ABDM_MODE;
    else process.env.ABDM_MODE = previousMode;
    if (previousNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNode;
    if (previousClient === undefined) delete process.env.ABDM_CLIENT_ID;
    else process.env.ABDM_CLIENT_ID = previousClient;
    if (previousClientSecret === undefined) delete process.env.ABDM_CLIENT_SECRET;
    else process.env.ABDM_CLIENT_SECRET = previousClientSecret;
    if (previousGateway === undefined) delete process.env.ABDM_GATEWAY_URL;
    else process.env.ABDM_GATEWAY_URL = previousGateway;
    if (previousHip === undefined) delete process.env.ABDM_HIP_ID;
    else process.env.ABDM_HIP_ID = previousHip;
    if (previousHiu === undefined) delete process.env.ABDM_HIU_ID;
    else process.env.ABDM_HIU_ID = previousHiu;
    setAbdmFetchForTests(null);
    resetAbdmSandboxClientForTests();
    await close?.();
  });

  function seedClinic() {
    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const tenantId = `tenant-fix-${suffix}`;
    const hfr = `IN-HIP-${suffix}`;
    const patientId = `pat-fix-${suffix}`;
    const now = new Date().toISOString();
    const email = `fix.${suffix}@example.com`;
    const abhaNumber = "91-1111-2222-3333";
    const abhaAddress = `fix.${suffix}@sbx`;
    getDb()
      .prepare(
        `INSERT INTO tenants (
           id, name, specialty, country, timezone, phone, trial_ends_at,
           ai_scribe_minutes_limit, ai_scribe_minutes_used, active_status, hfr_id, created_at, updated_at
         ) VALUES (?, 'Fix Clinic', 'General Medicine', 'India', 'IST (UTC+5:30)', '+91 20 4000 1000', ?, 500, 0, 1, ?, ?, ?)`
      )
      .run(tenantId, now, hfr, now, now);
    getDb()
      .prepare(
        `INSERT INTO patients (
           id, tenant_id, uhid, name, age, gender, phone, email, blood_group, allergies, chronic_conditions,
           emergency_contact, address, abha_number, abha_address, created_at
         ) VALUES (?, ?, ?, ?, 30, 'Female', ?, ?, 'O+', '[]', '[]', '', '', ?, ?, ?)`
      )
      .run(
        patientId,
        tenantId,
        `UHID-${patientId}`,
        patientId,
        `+91 96141${suffix.slice(0, 4)}`,
        `chart.${suffix}@example.com`,
        abhaNumber,
        abhaAddress,
        now
      );
    getDb()
      .prepare(
        `INSERT INTO users (
           id, tenant_id, email, password_hash, name, role, status, phone, last_login, created_at, patient_id
         ) VALUES (?, ?, ?, ?, 'Reception', 'receptionist', 'active', ?, ?, ?, '')`
      )
      .run(`user-fix-${suffix}`, tenantId, email, hashPassword("Lumera@2026"), "+91 96000 10041", now, now);
    return { tenantId, hfr, patientId, email, abhaNumber, abhaAddress };
  }

  async function staffToken(email: string): Promise<string> {
    const login = await jsonRequest(port, "POST", "/api/auth/login", {
      email,
      password: "Lumera@2026",
      skipOtp: true,
    });
    assert.equal(login.status, 200, String(login.json.error || "login"));
    return String(login.json.token || "");
  }

  function enableSandboxCreds() {
    process.env.NODE_ENV = "test";
    process.env.ABDM_MODE = "sandbox";
    process.env.ABDM_CLIENT_ID = "live-client-not-placeholder";
    process.env.ABDM_CLIENT_SECRET = "live-secret-not-placeholder";
    process.env.ABDM_GATEWAY_URL = "https://dev.abdm.gov.in/gateway";
    process.env.ABDM_HIP_ID = "IN-HIP-TEST";
    process.env.ABDM_HIU_ID = "IN-HIU-TEST";
  }

  it("normalizes generate-token ABHA digits and yearOfBirth", () => {
    assert.deepEqual(
      normalizeHipGenerateLinkTokenBody({
        abhaAddress: "user@sbx",
        abhaNumber: "91-0000-0000-0000",
        yearOfBirth: 1990,
      }),
      {
        abhaAddress: "user@sbx",
        abhaNumber: "91000000000000",
        yearOfBirth: "1990",
      }
    );
  });

  it("normalizes link/carecontext ABHA digits without mutating the caller", () => {
    const body = {
      abhaAddress: "user@sbx",
      abhaNumber: "91-0000-0000-0000",
    };
    assert.deepEqual(normalizeHipLinkCareContextBody(body), {
      abhaAddress: "user@sbx",
      abhaNumber: "91000000000000",
    });
    assert.equal(body.abhaNumber, "91-0000-0000-0000");
  });

  it("mounts the official Scan & Share callback alias and keeps the legacy HIP share path", async () => {
    const clinic = seedClinic();
    const body = { intent: "PROFILE_SHARE", hipId: clinic.hfr };
    for (const path of [SHARE_ALIAS, SHARE_ALIAS_SHORT, SHARE_LEGACY]) {
      const unsigned = await jsonRequest(port, "POST", path, body, { "X-HIP-ID": clinic.hfr });
      assert.equal(unsigned.status, 401, `${path} ${String(unsigned.json.error || unsigned.status)}`);
      const signed = await jsonRequest(port, "POST", path, body, {
        "X-HIP-ID": clinic.hfr,
        "X-ABDM-Signature": signAbdmCallback(GATEWAY_HMAC_SECRET, JSON.stringify(body)),
      });
      assert.equal(signed.status, 202, `${path} ${String(signed.json.error || "share")}`);
    }
    const missing = await jsonRequest(port, "POST", "/api/abdm/callback/api/hiecm/patient-share/v3/missing", body);
    assert.equal(missing.status, 404);
  });

  it("keeps the stub sandboxNotice on callback 401 and omits it in sandbox mode", async () => {
    const clinic = seedClinic();
    const body = { transactionId: "tx-notice", patient: { id: clinic.abhaAddress } };
    process.env.ABDM_MODE = "stub";
    const stubDenied = await jsonRequest(port, "POST", DISCOVER, body, { "X-HIP-ID": clinic.hfr });
    assert.equal(stubDenied.status, 401);
    assert.equal(stubDenied.json.abdmMode, "stub");
    assert.equal(stubDenied.json.sandboxNotice, NHA_SANDBOX_NOTICE);

    process.env.ABDM_MODE = "sandbox";
    try {
      const sandboxDenied = await jsonRequest(port, "POST", DISCOVER, body, { "X-HIP-ID": clinic.hfr });
      assert.equal(sandboxDenied.status, 401);
      assert.equal(sandboxDenied.json.abdmMode, "sandbox");
      assert.equal(sandboxDenied.json.sandboxNotice, undefined);
      assert.doesNotMatch(JSON.stringify(sandboxDenied.json), /Local stand-in until credentials are provisioned/);
    } finally {
      process.env.ABDM_MODE = "stub";
    }
  });

  it("sends consent.purpose.refUri on NHA v3 consent init", async () => {
    const clinic = seedClinic();
    const token = await staffToken(clinic.email);
    enableSandboxCreds();
    const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
    setAbdmFetchForTests(async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      seen.push({ url, body });
      if (url.endsWith("/gateway/v3/sessions")) {
        return new Response(JSON.stringify({ accessToken: "gw-token", expiresIn: 1800 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 202, headers: { "Content-Type": "application/json" } });
    });
    try {
      const init = await jsonRequest(
        port,
        "POST",
        "/api/abdm/hiu/consent-request/init",
        { patientId: clinic.patientId, abhaAddress: clinic.abhaAddress, purpose: "Care Management" },
        { Authorization: `Bearer ${token}` }
      );
      assert.equal(init.status, 200, String(init.json.error || "consent init"));
      const consentCall = seen.find((row) => row.url.endsWith("/consent/v3/request/init"));
      assert.ok(consentCall, "expected outbound consent init");
      const consent = (consentCall?.body.consent || {}) as { purpose?: { refUri?: string; code?: string } };
      assert.equal(consent.purpose?.code, "CAREMGT");
      assert.equal(consent.purpose?.refUri, PURPOSE_REF_URI);
    } finally {
      process.env.ABDM_MODE = "stub";
      setAbdmFetchForTests(null);
      resetAbdmSandboxClientForTests();
    }
  });

  it("strips ABHA dashes and stringifies yearOfBirth on HIP generate-token", async () => {
    const clinic = seedClinic();
    const token = await staffToken(clinic.email);
    enableSandboxCreds();
    const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
    setAbdmFetchForTests(async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      seen.push({ url, body });
      if (url.endsWith("/gateway/v3/sessions")) {
        return new Response(JSON.stringify({ accessToken: "gw-token", expiresIn: 1800 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 202, headers: { "Content-Type": "application/json" } });
    });
    try {
      const care = await jsonRequest(
        port,
        "POST",
        "/api/abdm/hip/link/care-context",
        { patientId: clinic.patientId, encounterId: "enc-fix", display: "OPD" },
        { Authorization: `Bearer ${token}` }
      );
      assert.equal(care.status, 200, String(care.json.error || "care-context"));
      const tokenCall = seen.find((row) => row.url.endsWith("/v3/token/generate-token"));
      assert.ok(tokenCall, "expected outbound generate-token");
      assert.equal(tokenCall?.body.abhaNumber, "91111122223333");
      assert.equal(typeof tokenCall?.body.yearOfBirth, "string");
      assert.equal(tokenCall?.body.yearOfBirth, String(new Date().getFullYear() - 30));

      await hipGenerateLinkToken(
        { abhaNumber: clinic.abhaNumber, yearOfBirth: 1990, abhaAddress: clinic.abhaAddress },
        clinic.hfr
      );
      const direct = seen.filter((row) => row.url.endsWith("/v3/token/generate-token")).at(-1);
      assert.equal(direct?.body.abhaNumber, "91111122223333");
      assert.equal(direct?.body.yearOfBirth, "1990");
    } finally {
      process.env.ABDM_MODE = "stub";
      setAbdmFetchForTests(null);
      resetAbdmSandboxClientForTests();
    }
  });

  it("strips ABHA dashes on outbound HIP link/carecontext", async () => {
    const clinic = seedClinic();
    enableSandboxCreds();
    const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
    setAbdmFetchForTests(async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      seen.push({ url, body });
      if (url.endsWith("/gateway/v3/sessions")) {
        return new Response(JSON.stringify({ accessToken: "gw-token", expiresIn: 1800 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 202, headers: { "Content-Type": "application/json" } });
    });
    try {
      const outboundBody = {
        abhaAddress: clinic.abhaAddress,
        abhaNumber: clinic.abhaNumber,
        patient: [],
      };
      await hipLinkCareContext(outboundBody, "link-token", clinic.hfr);
      assert.equal(outboundBody.abhaNumber, clinic.abhaNumber);
      const linkCall = seen.find((row) => row.url.endsWith("/hip/v3/link/carecontext"));
      assert.ok(linkCall, "expected outbound link/carecontext");
      assert.equal(linkCall?.body.abhaNumber, "91111122223333");
    } finally {
      process.env.ABDM_MODE = "stub";
      setAbdmFetchForTests(null);
      resetAbdmSandboxClientForTests();
    }
  });
});
