import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { createApiRouter } from "./api.ts";
import { attachUser } from "./auth.ts";
import { encryptFidelius, generateFideliusKeyMaterial } from "./abdm-fidelius.ts";
import { signAbdmCallback } from "./abdm-hmac.ts";
import { resetAbdmSandboxClientForTests, setAbdmFetchForTests } from "./abdm-sandbox-client.ts";
import { getDb, initDatabase } from "./db.ts";
import { deleteAbdmRuntimeState, getAbdmRuntimeState, listAbdmRuntimeStateKeys, putAbdmRuntimeState } from "./abdm-runtime-store.ts";
import { hashPassword } from "./password.ts";
import { attachHttpSecurity, corsShouldReject } from "./http-security.ts";
import { jsonRequest, startTestServer } from "./test-http.ts";

const GATEWAY_HMAC_SECRET = "test-abdm-nha-callback-hmac";
const DISCOVER = "/api/abdm/callback/api/v3/hip/patient/care-context/discover";
const LINK_INIT = "/api/abdm/callback/api/v3/hip/link/care-context/init";
const LINK_CONFIRM = "/api/abdm/callback/api/v3/hip/link/care-context/confirm";
const HIP_NOTIFY = "/api/abdm/callback/api/v3/consent/request/hip/notify";
const HIP_HI = "/api/abdm/callback/api/v3/hip/health-information/request";
const HIU_NOTIFY = "/api/abdm/callback/api/v3/hiu/consent/request/notify";
const HIU_FETCH = "/api/abdm/callback/api/v3/hiu/consent/on-fetch";
const HIU_TRANSFER = "/api/abdm/callback/api/v3/hiu/health-information/transfer";

describe("NHA ABDM callback routing and auth", () => {
  let port = 0;
  let close: (() => Promise<void>) | undefined;
  const previousSecret = process.env.ABDM_CALLBACK_SECRET;
  const previousMode = process.env.ABDM_MODE;

  before(async () => {
    if (!process.env.JWT_SECRET) process.env.JWT_SECRET = "test-jwt-secret-abdm-nha-callback";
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
    setAbdmFetchForTests(null);
    resetAbdmSandboxClientForTests();
    await close?.();
  });

  function seedClinic() {
    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const tenantId = `tenant-nha-${suffix}`;
    const hfr = `IN-HIP-${suffix}`;
    const patientId = `pat-nha-${suffix}`;
    const now = new Date().toISOString();
    const email = `nha.${suffix}@example.com`;
    getDb()
      .prepare(
        `INSERT INTO tenants (
           id, name, specialty, country, timezone, phone, trial_ends_at,
           ai_scribe_minutes_limit, ai_scribe_minutes_used, active_status, hfr_id, created_at, updated_at
         ) VALUES (?, 'NHA Clinic', 'General Medicine', 'India', 'IST (UTC+5:30)', '+91 20 4000 1000', ?, 500, 0, 1, ?, ?, ?)`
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
        "91-1111-2222-3333",
        `nha.${suffix}@sbx`,
        now
      );
    getDb()
      .prepare(
        `INSERT INTO users (
           id, tenant_id, email, password_hash, name, role, status, phone, last_login, created_at, patient_id
         ) VALUES (?, ?, ?, ?, 'Reception', 'receptionist', 'active', ?, ?, ?, '')`
      )
      .run(`user-nha-${suffix}`, tenantId, email, hashPassword("Lumera@2026"), "+91 96000 10041", now, now);
    return { tenantId, hfr, patientId, email, abhaAddress: `nha.${suffix}@sbx` };
  }

  it("mounts the required NHA v3 callback paths and rejects unsigned stub calls", async () => {
    const clinic = seedClinic();
    const body = { transactionId: "tx-1", patient: { id: clinic.abhaAddress } };
    for (const path of [DISCOVER, LINK_INIT, LINK_CONFIRM, HIP_NOTIFY, HIP_HI, HIU_NOTIFY, HIU_FETCH]) {
      const unsigned = await jsonRequest(port, "POST", path, body, { "X-HIP-ID": clinic.hfr, "X-HIU-ID": clinic.hfr });
      assert.equal(unsigned.status, 401, `${path} ${String(unsigned.json.error || "")}`);
    }
    const missing = await jsonRequest(port, "POST", "/api/abdm/callback/api/v3/does-not-exist", body);
    assert.equal(missing.status, 404);
  });

  it("accepts a matched HMAC on stub callback routes and maps discover by facility header", async () => {
    const clinic = seedClinic();
    const body = {
      transactionId: "tx-discover",
      patient: {
        id: clinic.abhaAddress,
        verifiedIdentifiers: [{ type: "ABHA_ADDRESS", value: clinic.abhaAddress }],
      },
    };
    const signed = await jsonRequest(port, "POST", DISCOVER, body, {
      "X-HIP-ID": clinic.hfr,
      "X-ABDM-Signature": signAbdmCallback(GATEWAY_HMAC_SECRET, JSON.stringify(body)),
    });
    assert.equal(signed.status, 202, String(signed.json.error || "discover"));
    assert.equal(signed.json.found, true);
  });

  it("does not let a staff session bypass callback verification", async () => {
    const clinic = seedClinic();
    const login = await jsonRequest(port, "POST", "/api/auth/login", {
      email: clinic.email,
      password: "Lumera@2026",
      skipOtp: true,
    });
    assert.equal(login.status, 200, String(login.json.error || "login"));
    const body = { transactionId: "tx-staff", patientId: clinic.patientId };
    const staff = await jsonRequest(port, "POST", DISCOVER, body, {
      Authorization: `Bearer ${String(login.json.token || "")}`,
      "X-HIP-ID": clinic.hfr,
    });
    assert.equal(staff.status, 401);
    const forged = await jsonRequest(port, "POST", HIP_NOTIFY, body, {
      Authorization: `Bearer ${String(login.json.token || "")}`,
      "X-HIP-ID": clinic.hfr,
      "X-ABDM-Signature": "sha256=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    });
    assert.equal(forged.status, 401);
  });

  it("sandbox callbacks require NHA headers and a verified gateway bearer token", async () => {
    const clinic = seedClinic();
    const previous = process.env.ABDM_MODE;
    const previousClient = process.env.ABDM_CLIENT_ID;
    process.env.ABDM_MODE = "sandbox";
    process.env.NODE_ENV = "test";
    process.env.ABDM_CLIENT_ID = "SBX_OUR_CLIENT";
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = publicKey.export({ format: "jwk" }) as crypto.JsonWebKey;
    const token = jwt.sign({ sub: "abdm-gateway", iss: "https://dev.abdm.gov.in" }, privateKey, {
      algorithm: "RS512",
      keyid: "sandbox-kid",
      expiresIn: "10m",
    });
    const foreignClient = jwt.sign(
      { sub: "other-hip", iss: "https://dev.abdm.gov.in", clientId: "SBX_OTHER_HIP" },
      privateKey,
      { algorithm: "RS512", keyid: "sandbox-kid", expiresIn: "10m" }
    );
    const ownClient = jwt.sign(
      { sub: "our-hip", iss: "https://dev.abdm.gov.in", clientId: "SBX_OUR_CLIENT" },
      privateKey,
      { algorithm: "RS512", keyid: "sandbox-kid", expiresIn: "10m" }
    );
    const otherClient = jwt.sign(
      { sub: "other-client", iss: "https://dev.abdm.gov.in", clientId: "clinic-bridge" },
      privateKey,
      { algorithm: "RS512", keyid: "sandbox-kid", expiresIn: "10m" }
    );
    const wrongIssuer = jwt.sign({ sub: "abdm-gateway", iss: "https://evil.example" }, privateKey, {
      algorithm: "RS512",
      keyid: "sandbox-kid",
      expiresIn: "10m",
    });
    setAbdmFetchForTests(async (input) => {
      const url = String(input);
      if (url.includes("/certs")) {
        return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "sandbox-kid", alg: "RS512", use: "sig" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 202, headers: { "Content-Type": "application/json" } });
    });
    try {
      const body = {
        transactionId: "tx-sbx",
        patient: { id: clinic.abhaAddress, verifiedIdentifiers: [{ type: "ABHA_ADDRESS", value: clinic.abhaAddress }] },
      };
      const hmacOnly = await jsonRequest(port, "POST", DISCOVER, body, {
        "X-HIP-ID": clinic.hfr,
        "X-ABDM-Signature": signAbdmCallback(GATEWAY_HMAC_SECRET, JSON.stringify(body)),
      });
      assert.equal(hmacOnly.status, 401);
      const noAuth = await jsonRequest(port, "POST", DISCOVER, body, {
        "REQUEST-ID": crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        "X-HIP-ID": clinic.hfr,
      });
      assert.equal(noAuth.status, 401);
      assert.match(String(noAuth.json.error || ""), /Authorization|bearer/i);

      const missingHeaders = await jsonRequest(port, "POST", DISCOVER, body, {
        Authorization: `Bearer ${token}`,
        "X-HIP-ID": clinic.hfr,
      });
      assert.equal(missingHeaders.status, 401);

      const ok = await jsonRequest(port, "POST", DISCOVER, body, {
        Authorization: `Bearer ${token}`,
        "REQUEST-ID": crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        "X-HIP-ID": clinic.hfr,
      });
      assert.equal(ok.status, 202, String(ok.json.error || "sandbox discover"));
      assert.equal(ok.json.found, true);

      const badToken = await jsonRequest(port, "POST", HIU_NOTIFY, { notification: { status: "GRANTED" } }, {
        Authorization: "Bearer not-a-jwt",
        "REQUEST-ID": crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        "X-HIU-ID": clinic.hfr,
      });
      assert.equal(badToken.status, 401);
      const foreign = await jsonRequest(port, "POST", DISCOVER, body, {
        Authorization: `Bearer ${foreignClient}`,
        "REQUEST-ID": crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        "X-HIP-ID": clinic.hfr,
      });
      assert.equal(foreign.status, 401);
      const other = await jsonRequest(port, "POST", DISCOVER, body, {
        Authorization: `Bearer ${otherClient}`,
        "REQUEST-ID": crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        "X-HIP-ID": clinic.hfr,
      });
      assert.equal(other.status, 401);
      putAbdmRuntimeState(
        "hiu-tx:tx-push",
        { tenantId: clinic.tenantId, consentId: "consent-push", facilityId: clinic.hfr },
        60_000
      );
      putAbdmRuntimeState(
        "hiu-tx:tx-own-push",
        { tenantId: clinic.tenantId, consentId: "consent-own-push", facilityId: clinic.hfr },
        60_000
      );
      const foreignPush = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        { transactionId: "tx-push", entries: [] },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(foreignPush.status, 202, String(foreignPush.json.error || "foreign HIP push"));
      const ownPush = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        { transactionId: "tx-own-push", entries: [] },
        { Authorization: `Bearer ${ownClient}`, "X-HIP-ID": clinic.hfr }
      );
      assert.equal(ownPush.status, 202, String(ownPush.json.error || "own HIP push"));
      for (const key of [
        ...listAbdmRuntimeStateKeys("hiu-pending:"),
        ...listAbdmRuntimeStateKeys("hiu-hi:"),
        ...listAbdmRuntimeStateKeys("hiu-tx:"),
        ...listAbdmRuntimeStateKeys("hiu-key:"),
      ]) {
        deleteAbdmRuntimeState(key);
      }
      const unknownPush = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        { transactionId: "tx-unknown-push", entries: [] },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(unknownPush.status, 401);
      putAbdmRuntimeState("hiu-hi:consent-early", { consentId: "consent-early", requestId: "req-early" }, 60_000);
      const earlyPush = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        { transactionId: "tx-early-push", pageNumber: 0, entries: [{ content: "page-0" }] },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(earlyPush.status, 202, String(earlyPush.json.error || "early HIP push"));
      assert.equal(earlyPush.json.pending, true);
      const secondPage = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        { transactionId: "tx-early-push", pageNumber: 1, entries: [{ content: "page-1" }] },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(secondPage.status, 202, String(secondPage.json.error || "second early page"));
      assert.ok(getAbdmRuntimeState("hiu-pending:tx-early-push:0"));
      assert.ok(getAbdmRuntimeState("hiu-pending:tx-early-push:1"));
      putAbdmRuntimeState(
        "hiu-tx:tx-early-push",
        { tenantId: clinic.tenantId, consentId: "consent-early", facilityId: clinic.hfr },
        60_000
      );
      const mappedPage = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        { transactionId: "tx-early-push", pageNumber: 2, entries: [{ content: "page-2" }] },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(mappedPage.status, 202, String(mappedPage.json.error || "mapped transfer drain"));
      assert.ok(getAbdmRuntimeState("hiu-pending:tx-early-push:0"));
      assert.ok(getAbdmRuntimeState("hiu-pending:tx-early-push:1"));
      const laterEarly = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        { transactionId: "tx-later-early", pageNumber: 0, entries: [{ content: "later-page" }] },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(laterEarly.status, 202, String(laterEarly.json.error || "later early transfer"));
      assert.equal(laterEarly.json.pending, true);
      assert.ok(getAbdmRuntimeState("hiu-pending:tx-later-early:0"));
      deleteAbdmRuntimeState("hiu-pending:tx-later-early:0");
      putAbdmRuntimeState(
        "hiu-pending:tx-other:0",
        { transactionId: "tx-other", pageNumber: 0, entries: [{ content: "other-page" }] },
        60_000
      );
      putAbdmRuntimeState(
        "hiu-tx:tx-early%",
        { tenantId: clinic.tenantId, consentId: "consent-early", facilityId: clinic.hfr },
        60_000
      );
      const wildcardDrain = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        { transactionId: "tx-early%", pageNumber: 0, entries: [{ content: "wildcard" }] },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(wildcardDrain.status, 202, String(wildcardDrain.json.error || "wildcard transfer"));
      assert.ok(getAbdmRuntimeState("hiu-pending:tx-early-push:0"));
      assert.ok(getAbdmRuntimeState("hiu-pending:tx-other:0"));
      const hiuKeys = generateFideliusKeyMaterial();
      const hipKeys = generateFideliusKeyMaterial();
      putAbdmRuntimeState(
        "hiu-key:consent-early",
        { ...hiuKeys, consentId: "consent-early" },
        60_000
      );
      const encryptPage = (label: string) =>
        encryptFidelius({
          plaintext: JSON.stringify({ resourceType: "Bundle", id: label }),
          senderPrivateKey: hipKeys.privateKey,
          requesterPublicKey: hiuKeys.publicKey,
          senderNonce: hipKeys.nonce,
          requesterNonce: hiuKeys.nonce,
        });
      const keyMaterial = { dhPublicKey: { keyValue: hipKeys.publicKey }, nonce: hipKeys.nonce };
      putAbdmRuntimeState(
        "hiu-pending:tx-early-push:0",
        { transactionId: "tx-early-push", pageNumber: 0, entries: [{ content: encryptPage("page-0") }], keyMaterial },
        60_000
      );
      putAbdmRuntimeState(
        "hiu-pending:tx-early-push:1",
        { transactionId: "tx-early-push", pageNumber: 1, entries: [{ content: encryptPage("page-1") }], keyMaterial },
        60_000
      );
      const decryptedDrain = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        {
          transactionId: "tx-early-push",
          pageNumber: 2,
          consentId: "wrong-consent",
          entries: [{ content: encryptPage("page-2") }],
          keyMaterial,
        },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(decryptedDrain.status, 202, String(decryptedDrain.json.error || "decrypted drain"));
      assert.equal(decryptedDrain.json.decryptedEntries, 3);
      assert.equal(getAbdmRuntimeState("hiu-pending:tx-early-push:0"), undefined);
      assert.equal(getAbdmRuntimeState("hiu-pending:tx-early-push:1"), undefined);
      assert.ok(getAbdmRuntimeState("hiu-pending:tx-other:0"));
      deleteAbdmRuntimeState("hiu-pending:tx-other:0");
      putAbdmRuntimeState(
        "hiu-pending:tx-early-push:2",
        { transactionId: "tx-early-push", pageNumber: 2, entries: [{ content: "stale-page" }] },
        60_000
      );
      const replacedPage = await jsonRequest(
        port,
        "POST",
        HIU_TRANSFER,
        {
          transactionId: "tx-early-push",
          pageNumber: 2,
          entries: [{ content: encryptPage("page-2-retry") }],
          keyMaterial,
        },
        { Authorization: `Bearer ${foreignClient}`, "X-HIP-ID": "IN-OTHER-HIP" }
      );
      assert.equal(replacedPage.status, 202, String(replacedPage.json.error || "mapped page retry"));
      assert.equal(replacedPage.json.decryptedEntries, 1);
      assert.equal(getAbdmRuntimeState("hiu-pending:tx-early-push:2"), undefined);
      const badIss = await jsonRequest(port, "POST", DISCOVER, body, {
        Authorization: `Bearer ${wrongIssuer}`,
        "REQUEST-ID": crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        "X-HIP-ID": clinic.hfr,
      });
      assert.equal(badIss.status, 401);

      const unboundInit = await jsonRequest(
        port,
        "POST",
        LINK_INIT,
        { transactionId: "tx-missing-discover", patient: [{ referenceNumber: "x" }] },
        {
          Authorization: `Bearer ${token}`,
          "REQUEST-ID": crypto.randomUUID(),
          TIMESTAMP: new Date().toISOString(),
          "X-HIP-ID": clinic.hfr,
        }
      );
      assert.equal(unboundInit.status, 400);

      const discoverBody = {
        transactionId: "tx-link",
        patient: { id: clinic.abhaAddress, verifiedIdentifiers: [{ type: "ABHA_ADDRESS", value: clinic.abhaAddress }] },
      };
      const discovered = await jsonRequest(port, "POST", DISCOVER, discoverBody, {
        Authorization: `Bearer ${token}`,
        "REQUEST-ID": crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        "X-HIP-ID": clinic.hfr,
      });
      assert.equal(discovered.status, 202, String(discovered.json.error || "discover before link"));
      const initBody = { transactionId: "tx-link", patient: [{ referenceNumber: "x" }] };
      const initiated = await jsonRequest(port, "POST", LINK_INIT, initBody, {
        Authorization: `Bearer ${token}`,
        "REQUEST-ID": crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        "X-HIP-ID": clinic.hfr,
      });
      assert.equal(initiated.status, 202, String(initiated.json.error || "link init"));
      const linkRef = String(initiated.json.linkRefNumber || "");
      assert.ok(linkRef);
      const badOtp = await jsonRequest(
        port,
        "POST",
        LINK_CONFIRM,
        { confirmation: { linkRefNumber: linkRef, token: "000000" } },
        {
          Authorization: `Bearer ${token}`,
          "REQUEST-ID": crypto.randomUUID(),
          TIMESTAMP: new Date().toISOString(),
          "X-HIP-ID": clinic.hfr,
        }
      );
      assert.equal(badOtp.status, 400);
      const goodOtp = await jsonRequest(
        port,
        "POST",
        LINK_CONFIRM,
        { confirmation: { linkRefNumber: linkRef, token: "123456" } },
        {
          Authorization: `Bearer ${token}`,
          "REQUEST-ID": crypto.randomUUID(),
          TIMESTAMP: new Date().toISOString(),
          "X-HIP-ID": clinic.hfr,
        }
      );
      assert.equal(goodOtp.status, 202, String(goodOtp.json.error || "link confirm"));
    } finally {
      if (previous === undefined) delete process.env.ABDM_MODE;
      else process.env.ABDM_MODE = previous;
      if (previousClient === undefined) delete process.env.ABDM_CLIENT_ID;
      else process.env.ABDM_CLIENT_ID = previousClient;
      setAbdmFetchForTests(null);
      resetAbdmSandboxClientForTests();
    }
  });
});

describe("NHA callback Origin exemption", () => {
  it("production CORS allows callback POSTs without Origin and still blocks other ABDM APIs", () => {
    const prod = { NODE_ENV: "production", ALLOWED_ORIGINS: "https://www.mylumera.in" } as NodeJS.ProcessEnv;
    const fakeReq = (p: string, method = "POST") =>
      ({ headers: {}, path: p, originalUrl: p, method }) as unknown as express.Request;
    assert.equal(corsShouldReject(fakeReq(DISCOVER), prod), false);
    assert.equal(corsShouldReject(fakeReq("/api/abdm/status", "GET"), prod), true);
    assert.equal(corsShouldReject(fakeReq("/api/abdm/v3/registration/aadhaar/generateOtp"), prod), true);
  });

  it("HTTP stack lets a cookieless callback past Origin checks", async () => {
    const app = express();
    attachHttpSecurity(app, {
      NODE_ENV: "production",
      ALLOWED_ORIGINS: "https://www.mylumera.in",
    } as NodeJS.ProcessEnv);
    app.use(express.json());
    app.use(attachUser);
    app.use("/api", createApiRouter());
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server.once("listening", () => resolve());
      server.once("error", reject);
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no port");
    try {
      const callback = await fetch(`http://127.0.0.1:${addr.port}${DISCOVER}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: "tx" }),
      });
      const callbackJson = (await callback.json().catch(() => ({}))) as Record<string, unknown>;
      assert.notEqual(String(callbackJson.error || ""), "Origin not allowed");
      assert.notEqual(callback.status, 403);

      const status = await fetch(`http://127.0.0.1:${addr.port}/api/abdm/status`);
      assert.equal(status.status, 403);
      const statusJson = (await status.json()) as Record<string, unknown>;
      assert.equal(statusJson.error, "Origin not allowed");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
