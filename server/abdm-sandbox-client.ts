/**
 * Outbound NHA ABDM sandbox HTTP client.
 * Used only when ABDM_MODE=sandbox. Stub mode never calls this module's network helpers
 * from request handlers. Credentials are read from the environment at call time.
 */

import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import {
  abdmCertsUrls,
  abdmHiecmBaseUrl,
  abdmSessionsUrl,
  readAbdmAbhaBaseUrl,
  readAbdmClientId,
  readAbdmClientSecret,
  readAbdmCmId,
  readAbdmHipId,
  readAbdmHiuId,
} from "./abdm-config.ts";
import { assertAbdmSandboxCreds } from "./abdm-mode.ts";
import { hasDurableAbdmRequestId, rememberDurableAbdmRequestId } from "./abdm-runtime-store.ts";

export type AbdmFetch = typeof fetch;

let abdmFetchImpl: AbdmFetch = globalThis.fetch.bind(globalThis);

/** Test-only fetch override. No-op unless NODE_ENV is test. */
export function setAbdmFetchForTests(impl: AbdmFetch | null): void {
  if (process.env.NODE_ENV !== "test") return;
  abdmFetchImpl = impl ?? globalThis.fetch.bind(globalThis);
}

export function abdmFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return abdmFetchImpl(input, init);
}

type CachedSession = { accessToken: string; expiresAt: number; tokenType: string };
let cachedGatewaySession: CachedSession | null = null;

type CachedCert = { publicKeyPem: string; encryptionAlgorithm: string; expiresAt: number };
let cachedAbhaCert: CachedCert | null = null;

type JwkRsa = { kty?: string; n?: string; e?: string; kid?: string; alg?: string };
type CachedJwks = { keys: JwkRsa[]; expiresAt: number };
let cachedJwks: CachedJwks | null = null;

const outboundRequestIds = new Map<string, number>();

export function resetAbdmSandboxClientForTests(): void {
  if (process.env.NODE_ENV !== "test") return;
  cachedGatewaySession = null;
  cachedAbhaCert = null;
  cachedJwks = null;
  outboundRequestIds.clear();
}

export function rememberAbdmOutboundRequestId(requestId: string): void {
  const id = String(requestId || "").trim();
  if (!id) return;
  outboundRequestIds.set(id, Date.now());
  try {
    rememberDurableAbdmRequestId(id);
  } catch {
    /* db may be unavailable during isolated unit tests */
  }
}

export function hasAbdmOutboundRequestId(requestId: string): boolean {
  const id = String(requestId || "").trim();
  if (!id) return false;
  const at = outboundRequestIds.get(id);
  if (at && Date.now() - at <= 30 * 60 * 1000) return true;
  if (at) outboundRequestIds.delete(id);
  try {
    return hasDurableAbdmRequestId(id);
  } catch {
    return false;
  }
}

function assertGatewayOk(status: number, json: Record<string, unknown>, label: string): void {
  if (status >= 200 && status < 300) return;
  throw Object.assign(new Error(`${label} failed with HTTP ${status}`), { status: 502, details: json });
}

type HiecmCallOpts = { hip?: boolean; hiu?: boolean; linkToken?: string; facilityId?: string; requestId?: string };

function resolveFacilityId(opts: HiecmCallOpts | undefined, role: "hip" | "hiu"): string {
  const fromCall = String(opts?.facilityId || "").trim();
  if (fromCall) return fromCall;
  return role === "hiu" ? readAbdmHiuId() : readAbdmHipId();
}

export function isoTimestamp(now = new Date()): string {
  return now.toISOString();
}

export function newRequestId(): string {
  return crypto.randomUUID();
}

function pemFromPublicKeyField(publicKey: string): string {
  const trimmed = String(publicKey || "").trim();
  if (trimmed.includes("BEGIN PUBLIC KEY")) return trimmed;
  const body = trimmed.replace(/\s+/g, "");
  const lines = body.match(/.{1,64}/g) || [body];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----`;
}

/** RSA-OAEP with SHA-1, matching NHA `RSA/ECB/OAEPWithSHA-1AndMGF1Padding`. */
export function encryptWithAbhaPublicKey(plain: string, publicKeyPem: string): string {
  const encrypted = crypto.publicEncrypt(
    {
      key: publicKeyPem,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha1",
    },
    Buffer.from(String(plain), "utf8")
  );
  return encrypted.toString("base64");
}

export function decryptWithAbhaPrivateKeyForTests(cipherB64: string, privateKeyPem: string): string {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("decrypt helper is test-only");
  }
  const decrypted = crypto.privateDecrypt(
    {
      key: privateKeyPem,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha1",
    },
    Buffer.from(cipherB64, "base64")
  );
  return decrypted.toString("utf8");
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { data: parsed };
  } catch {
    return { raw: text.slice(0, 300) };
  }
}

function gatewayHeaders(opts?: {
  token?: string;
  hipId?: string;
  hiuId?: string;
  linkToken?: string;
  requestId?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "REQUEST-ID": opts?.requestId || newRequestId(),
    TIMESTAMP: isoTimestamp(),
    "X-CM-ID": readAbdmCmId(),
  };
  if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts?.hipId) headers["X-HIP-ID"] = opts.hipId;
  if (opts?.hiuId) headers["X-HIU-ID"] = opts.hiuId;
  if (opts?.linkToken) headers["X-LINK-TOKEN"] = opts.linkToken;
  return headers;
}

export async function getAbdmGatewaySession(env: NodeJS.ProcessEnv = process.env): Promise<CachedSession> {
  assertAbdmSandboxCreds(env);
  if (cachedGatewaySession && cachedGatewaySession.expiresAt > Date.now() + 60_000) {
    return cachedGatewaySession;
  }
  const requestId = newRequestId();
  rememberAbdmOutboundRequestId(requestId);
  const res = await abdmFetch(abdmSessionsUrl(env), {
    method: "POST",
    headers: gatewayHeaders({ requestId }),
    body: JSON.stringify({
      clientId: readAbdmClientId(env),
      clientSecret: readAbdmClientSecret(env),
      grantType: "client_credentials",
    }),
  });
  const json = await readJson(res);
  const accessToken = String(json.accessToken || json.access_token || "").trim();
  if (!res.ok || !accessToken) {
    throw Object.assign(new Error("ABDM gateway session failed"), { status: 502, details: json });
  }
  const expiresIn = Number(json.expiresIn || json.expires_in || 1800);
  cachedGatewaySession = {
    accessToken,
    expiresAt: Date.now() + Math.max(60, expiresIn) * 1000,
    tokenType: String(json.tokenType || json.token_type || "Bearer"),
  };
  return cachedGatewaySession;
}

export async function getAbhaPublicCertificate(): Promise<CachedCert> {
  if (cachedAbhaCert && cachedAbhaCert.expiresAt > Date.now()) return cachedAbhaCert;
  const session = await getAbdmGatewaySession();
  const res = await abdmFetch(`${readAbdmAbhaBaseUrl()}/profile/public/certificate`, {
    method: "GET",
    headers: gatewayHeaders({ token: session.accessToken }),
  });
  const json = await readJson(res);
  const publicKey = String(json.publicKey || "").trim();
  if (!res.ok || !publicKey) {
    throw Object.assign(new Error("ABHA public certificate fetch failed"), { status: 502, details: json });
  }
  cachedAbhaCert = {
    publicKeyPem: pemFromPublicKeyField(publicKey),
    encryptionAlgorithm: String(json.encryptionAlgorithm || "RSA/ECB/OAEPWithSHA-1AndMGF1Padding"),
    expiresAt: Date.now() + 30 * 60 * 1000,
  };
  return cachedAbhaCert;
}

export async function encryptAbhaField(plain: string): Promise<string> {
  const cert = await getAbhaPublicCertificate();
  return encryptWithAbhaPublicKey(plain, cert.publicKeyPem);
}

async function abhaPost(path: string, body: unknown, extra?: { token?: string }): Promise<Record<string, unknown>> {
  const session = await getAbdmGatewaySession();
  const requestId = newRequestId();
  rememberAbdmOutboundRequestId(requestId);
  const headers = gatewayHeaders({ token: session.accessToken, requestId });
  if (extra?.token) headers["X-Token"] = `Bearer ${extra.token}`;
  const res = await abdmFetch(`${readAbdmAbhaBaseUrl()}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  if (!res.ok) {
    throw Object.assign(new Error(String(json.message || json.error || "ABHA request failed")), {
      status: res.status >= 400 && res.status < 600 ? res.status : 502,
      details: json,
    });
  }
  return json;
}

async function abhaGet(path: string, abhaToken: string): Promise<Record<string, unknown>> {
  const session = await getAbdmGatewaySession();
  const res = await abdmFetch(`${readAbdmAbhaBaseUrl()}${path}`, {
    method: "GET",
    headers: {
      ...gatewayHeaders({ token: session.accessToken }),
      "X-Token": `Bearer ${abhaToken}`,
    },
  });
  const json = await readJson(res);
  if (!res.ok) {
    throw Object.assign(new Error(String(json.message || json.error || "ABHA profile request failed")), {
      status: res.status >= 400 && res.status < 600 ? res.status : 502,
      details: json,
    });
  }
  return json;
}

export async function requestAbhaAadhaarOtp(aadhaar: string): Promise<{ txnId: string; message: string }> {
  const loginId = await encryptAbhaField(aadhaar);
  const json = await abhaPost("/enrollment/request/otp", {
    txnId: "",
    scope: ["abha-enrol"],
    loginHint: "aadhaar",
    loginId,
    otpSystem: "aadhaar",
  });
  const txnId = String(json.txnId || "").trim();
  if (!txnId) {
    throw Object.assign(new Error("ABHA OTP request did not return txnId"), { status: 502, details: json });
  }
  return { txnId, message: String(json.message || "OTP sent") };
}

export async function enrolAbhaByAadhaar(opts: {
  txnId: string;
  otp: string;
  mobile?: string;
}): Promise<Record<string, unknown>> {
  const otpValue = await encryptAbhaField(opts.otp);
  return abhaPost("/enrollment/enrol/byAadhaar", {
    authData: {
      authMethods: ["otp"],
      otp: {
        timeStamp: isoTimestamp(),
        txnId: opts.txnId,
        otpValue,
        mobile: String(opts.mobile || "").replace(/\D/g, "").slice(-10),
      },
    },
    consent: { code: "abha-enrollment", version: "1.4" },
  });
}

export async function searchAbhaByMobile(mobile: string): Promise<Record<string, unknown>> {
  const encrypted = await encryptAbhaField(mobile.replace(/\D/g, "").slice(-10));
  return abhaPost("/profile/account/abha/search", {
    scope: ["search-abha"],
    mobile: encrypted,
  });
}

export async function fetchAbhaProfile(abhaToken: string): Promise<Record<string, unknown>> {
  return abhaGet("/profile/account", abhaToken);
}

async function hiecmPost(
  path: string,
  body: unknown,
  opts?: HiecmCallOpts
): Promise<{ status: number; json: Record<string, unknown>; requestId: string }> {
  const session = await getAbdmGatewaySession();
  const requestId = String(opts?.requestId || "").trim() || newRequestId();
  rememberAbdmOutboundRequestId(requestId);
  const hipId = opts?.hip ? resolveFacilityId(opts, "hip") : "";
  const hiuId = opts?.hiu ? resolveFacilityId(opts, "hiu") : "";
  if (opts?.hip && !hipId) {
    throw Object.assign(new Error("HIP call requires a facility id"), { status: 503 });
  }
  if (opts?.hiu && !hiuId) {
    throw Object.assign(new Error("HIU call requires a facility id"), { status: 503 });
  }
  const res = await abdmFetch(`${abdmHiecmBaseUrl()}${path}`, {
    method: "POST",
    headers: gatewayHeaders({
      token: session.accessToken,
      requestId,
      hipId: hipId || undefined,
      hiuId: hiuId || undefined,
      linkToken: opts?.linkToken,
    }),
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  assertGatewayOk(res.status, json, path);
  return { status: res.status, json, requestId };
}

export async function updateAbdmBridgeUrl(url: string) {
  const session = await getAbdmGatewaySession();
  const requestId = newRequestId();
  rememberAbdmOutboundRequestId(requestId);
  const res = await abdmFetch(`${abdmHiecmBaseUrl()}/gateway/v3/bridge/url`, {
    method: "PATCH",
    headers: gatewayHeaders({ token: session.accessToken, requestId }),
    body: JSON.stringify({ url }),
  });
  const json = await readJson(res);
  assertGatewayOk(res.status, json, "bridge url");
  return { status: res.status, json, requestId };
}

function copyBodyRecord(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return { ...(body as Record<string, unknown>) };
}

function stripAbhaNumber(rec: Record<string, unknown>): void {
  if (rec.abhaNumber != null) rec.abhaNumber = String(rec.abhaNumber).replace(/\D/g, "");
}

/** NHA generate-token wants a 14-digit ABHA number and yearOfBirth as a string. */
export function normalizeHipGenerateLinkTokenBody(body: unknown): unknown {
  const rec = copyBodyRecord(body);
  if (!rec) return body;
  stripAbhaNumber(rec);
  if (rec.yearOfBirth != null && rec.yearOfBirth !== "") rec.yearOfBirth = String(rec.yearOfBirth);
  return rec;
}

/** NHA link/carecontext wants the same 14-digit ABHA number used for the link token. */
export function normalizeHipLinkCareContextBody(body: unknown): unknown {
  const rec = copyBodyRecord(body);
  if (!rec) return body;
  stripAbhaNumber(rec);
  return rec;
}

export async function hipGenerateLinkToken(body: unknown, facilityId?: string, requestId?: string) {
  return hiecmPost("/v3/token/generate-token", normalizeHipGenerateLinkTokenBody(body), {
    hip: true,
    facilityId,
    requestId,
  });
}

export async function hipLinkCareContext(body: unknown, linkToken?: string, facilityId?: string) {
  return hiecmPost("/hip/v3/link/carecontext", normalizeHipLinkCareContextBody(body), {
    hip: true,
    linkToken,
    facilityId,
  });
}

export async function hipNotifyCareContext(body: unknown, linkToken?: string, facilityId?: string) {
  return hiecmPost("/hip/v3/link/context/notify", body, { hip: true, linkToken, facilityId });
}

export async function hipOnDiscover(body: unknown, facilityId?: string) {
  return hiecmPost("/user-initiated-linking/v3/patient/care-context/on-discover", body, { hip: true, facilityId });
}

export async function hipOnLinkInit(body: unknown, facilityId?: string) {
  return hiecmPost("/user-initiated-linking/v3/link/care-context/on-init", body, { hip: true, facilityId });
}

export async function hipOnLinkConfirm(body: unknown, facilityId?: string) {
  return hiecmPost("/user-initiated-linking/v3/link/care-context/on-confirm", body, { hip: true, facilityId });
}

export async function hipConsentOnNotify(body: unknown, facilityId?: string) {
  return hiecmPost("/consent/v3/request/hip/on-notify", body, { hip: true, facilityId });
}

export async function hipHealthInfoOnRequest(body: unknown, facilityId?: string) {
  return hiecmPost("/data-flow/v3/health-information/hip/on-request", body, { hip: true, facilityId });
}

export async function hipHealthInfoNotify(body: unknown, facilityId?: string) {
  return hiecmPost("/data-flow/v3/health-information/notify", body, { hip: true, facilityId });
}

function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase();
  if (ip === "127.0.0.1" || ip === "::1" || ip === "0.0.0.0") return true;
  if (ip.startsWith("10.") || ip.startsWith("192.168.") || ip.startsWith("169.254.")) return true;
  if (ip.startsWith("172.")) {
    const second = Number(ip.split(".")[1] || 0);
    if (second >= 16 && second <= 31) return true;
  }
  if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:")) return true;
  return false;
}

/** Reject SSRF targets before any health-information push. */
export async function assertSafeAbdmPushUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(String(raw || ""));
  } catch {
    throw Object.assign(new Error("dataPushUrl is invalid"), { status: 400 });
  }
  const allowHttp = process.env.NODE_ENV === "test" && url.protocol === "http:";
  if (url.protocol !== "https:" && !allowHttp) {
    throw Object.assign(new Error("dataPushUrl must be https"), { status: 400 });
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host === "metadata.google.internal") {
    throw Object.assign(new Error("dataPushUrl host is not allowed"), { status: 400 });
  }
  if (net.isIP(host) && isPrivateAddress(host)) {
    throw Object.assign(new Error("dataPushUrl host is not allowed"), { status: 400 });
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some((row) => isPrivateAddress(row.address))) {
    throw Object.assign(new Error("dataPushUrl host is not allowed"), { status: 400 });
  }
  return url;
}

export async function hipPushHealthInformation(dataPushUrl: string, body: unknown, facilityId?: string) {
  await assertSafeAbdmPushUrl(dataPushUrl);
  const session = await getAbdmGatewaySession();
  const requestId = newRequestId();
  rememberAbdmOutboundRequestId(requestId);
  const hipId = String(facilityId || readAbdmHipId() || "").trim();
  if (!hipId) throw Object.assign(new Error("HIP push requires a facility id"), { status: 503 });
  const headers = gatewayHeaders({ token: session.accessToken, requestId, hipId });
  const res = await abdmFetch(dataPushUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "manual",
  });
  if (res.status >= 300 && res.status < 400) {
    throw Object.assign(new Error("dataPushUrl redirect is not allowed"), { status: 400 });
  }
  const json = await readJson(res);
  assertGatewayOk(res.status, json, "health information push");
  return { status: res.status, json, requestId };
}

export async function hiuConsentRequestInit(body: unknown, facilityId?: string) {
  return hiecmPost("/consent/v3/request/init", body, { hiu: true, facilityId });
}

export async function hiuConsentRequestStatus(body: unknown, facilityId?: string) {
  return hiecmPost("/consent/v3/request/status", body, { hiu: true, facilityId });
}

export async function hiuConsentFetch(body: unknown, facilityId?: string) {
  return hiecmPost("/consent/v3/fetch", body, { hiu: true, facilityId });
}

export async function hiuConsentOnNotify(body: unknown, facilityId?: string) {
  return hiecmPost("/consent/v3/request/hiu/on-notify", body, { hiu: true, facilityId });
}

export async function hiuHealthInformationRequest(body: unknown, facilityId?: string, requestId?: string) {
  return hiecmPost("/data-flow/v3/health-information/request", body, { hiu: true, facilityId, requestId });
}

export async function fetchAbdmJwks(): Promise<JwkRsa[]> {
  if (cachedJwks && cachedJwks.expiresAt > Date.now()) return cachedJwks.keys;
  const urls = abdmCertsUrls();
  let lastError: unknown;
  for (const url of urls) {
    try {
      const res = await abdmFetch(url, {
        method: "GET",
        headers: gatewayHeaders(),
      });
      const json = await readJson(res);
      const keys = Array.isArray(json.keys) ? (json.keys as JwkRsa[]) : [];
      if (res.ok && keys.length) {
        cachedJwks = { keys, expiresAt: Date.now() + 60 * 60 * 1000 };
        return keys;
      }
    } catch (err) {
      lastError = err;
    }
  }
  throw Object.assign(new Error("ABDM JWKS fetch failed"), { status: 502, details: lastError });
}

export function pemFromJwk(jwk: JwkRsa): string {
  const key = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: "jwk" });
  return key.export({ type: "spki", format: "pem" }).toString();
}
