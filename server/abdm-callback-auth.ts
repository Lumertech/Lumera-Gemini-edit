/**
 * NHA callback authentication for `/api/abdm/callback`.
 * Sandbox verifies REQUEST-ID, TIMESTAMP, facility headers, and the gateway Bearer JWT.
 * Stub/tests keep HMAC (`X-ABDM-Signature`). A user session never replaces these checks.
 */

import type { Request } from "express";
import jwt from "jsonwebtoken";
import { resolveAbdmMode } from "./abdm-mode.ts";
import { abdmGatewayOrigin, readAbdmClientId, readAbdmCmId, readAbdmHipId, readAbdmHiuId, readAbdmJwtIssuer } from "./abdm-config.ts";
import { callbackHmac } from "./abdm-internal.ts";
import { fetchAbdmJwks, hasAbdmOutboundRequestId, pemFromJwk } from "./abdm-sandbox-client.ts";
import type { AbdmCallbackAuth } from "./abdm-hmac.ts";
import { getDb } from "./db.ts";

const TIMESTAMP_SKEW_MS = 10 * 60 * 1000;

export type NhaCallbackAuth =
  | { ok: true; matched: true; via: "hmac" | "nha" }
  | { ok: false; status: number; error: string };

function headerValue(req: Request, names: string[]): string {
  for (const name of names) {
    const raw = req.headers[name] ?? req.headers[name.toLowerCase()];
    if (typeof raw === "string" && raw.trim()) return raw.trim();
    if (Array.isArray(raw) && typeof raw[0] === "string" && raw[0].trim()) return raw[0].trim();
  }
  return "";
}

export function nhaRequestId(req: Request): string {
  return headerValue(req, ["request-id", "REQUEST-ID"]);
}

export function nhaTimestamp(req: Request): string {
  return headerValue(req, ["timestamp", "TIMESTAMP"]);
}

export function nhaHipId(req: Request): string {
  return headerValue(req, ["x-hip-id", "X-HIP-ID"]);
}

export function nhaHiuId(req: Request): string {
  return headerValue(req, ["x-hiu-id", "X-HIU-ID"]);
}

export function nhaBearerToken(req: Request): string {
  const raw = headerValue(req, ["authorization", "Authorization"]);
  if (!raw.toLowerCase().startsWith("bearer ")) return "";
  return raw.slice(7).trim();
}

export function timestampWithinSkew(value: string, now = Date.now()): boolean {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  return Math.abs(now - parsed) <= TIMESTAMP_SKEW_MS;
}

function hmacDecision(req: Request): AbdmCallbackAuth {
  return callbackHmac(req);
}

function normalizeIssuer(value: string): string {
  return String(value || "").trim().replace(/\/$/, "").toLowerCase();
}

function issuerMatchesGateway(iss: string): boolean {
  const actual = normalizeIssuer(iss);
  if (!actual) return false;
  const expected = normalizeIssuer(readAbdmJwtIssuer());
  if (expected) return actual === expected;
  try {
    const issuerHost = new URL(iss).host.toLowerCase();
    const gatewayHost = new URL(abdmGatewayOrigin()).host.toLowerCase();
    return Boolean(issuerHost && gatewayHost && issuerHost === gatewayHost);
  } catch {
    return false;
  }
}

function facilityIsServed(facilityId: string): boolean {
  const id = String(facilityId || "").trim();
  if (!id) return false;
  if (id === readAbdmHipId() || id === readAbdmHiuId()) return true;
  try {
    const row = getDb()
      .prepare("SELECT id FROM tenants WHERE hfr_id = ? AND TRIM(hfr_id) != ''")
      .get(id) as { id?: string } | undefined;
    return Boolean(row?.id);
  } catch {
    return false;
  }
}

function claimValues(payload: jwt.JwtPayload, names: string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    const raw = payload[name];
    if (typeof raw === "string" && raw.trim()) out.push(raw.trim());
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === "string" && item.trim()) out.push(item.trim());
      }
    }
  }
  return out;
}

async function verifyGatewayJwt(token: string, facilityId = "", allowPeerSession = false): Promise<boolean> {
  if (!token) return false;
  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || typeof decoded === "string" || !decoded.header) return false;
  const kid = String(decoded.header.kid || "");
  const keys = await fetchAbdmJwks();
  const candidates = kid ? keys.filter((key) => !key.kid || key.kid === kid) : keys;
  const tryKeys = candidates.length ? candidates : keys;
  for (const jwk of tryKeys) {
    try {
      const payload = jwt.verify(token, pemFromJwk(jwk), { algorithms: ["RS512", "RS256"] });
      if (!payload || typeof payload === "string") continue;
      if (!payload.exp) return false;
      if (!issuerMatchesGateway(String(payload.iss || ""))) return false;
      const ours = readAbdmClientId();
      const clientIds = claimValues(payload, ["clientId", "client_id", "azp"]);
      // Gateway callbacks reject integrator session tokens. The HIU transfer URL is
      // called directly by the sending HIP, which authenticates with its own session token.
      if (!allowPeerSession) {
        if (ours && clientIds.some((id) => id === ours)) return false;
        const allowedClientIds = new Set(
          ["sbx", "abdm", String(process.env.ABDM_JWT_EXPECTED_CLIENT_ID || "").trim().toLowerCase()].filter(Boolean)
        );
        if (clientIds.some((id) => !allowedClientIds.has(id.toLowerCase()))) return false;
      }
      const cm = readAbdmCmId().toLowerCase();
      const systems = claimValues(payload, ["system", "cmId", "cm_id"]).map((value) => value.toLowerCase());
      if (systems.length && cm && !systems.some((value) => value === cm || value === "sbx" || value === "abdm")) {
        return false;
      }
      const facilityClaims = claimValues(payload, ["hipId", "hiuId", "hrpId", "serviceId", "service_id", "facilityId"]);
      if (facilityId && facilityClaims.length && !facilityClaims.some((value) => value === facilityId)) {
        return false;
      }
      return true;
    } catch {
      /* try next key */
    }
  }
  return false;
}

function responseRequestId(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const rec = body as Record<string, unknown>;
  const response = rec.response;
  if (response && typeof response === "object") {
    return String((response as Record<string, unknown>).requestId || "").trim();
  }
  return String(rec.requestId || rec.respRequestId || "").trim();
}

/**
 * Gateway-only. HMAC match is accepted for stub/tests.
 * Sandbox requires NHA headers and a verified gateway token.
 * Session cookies / staff Bearer tokens are ignored.
 */
export async function authorizeNhaCallback(
  req: Request,
  opts?: {
    roleHeader?: "hip" | "hiu" | "either";
    answersOutbound?: boolean;
    allowPeerSession?: boolean;
    directTransfer?: boolean;
  }
): Promise<NhaCallbackAuth> {
  if (req.user?.role === "patient") {
    return { ok: false, status: 403, error: "Insufficient permissions" };
  }

  const hmac = hmacDecision(req);
  const mode = resolveAbdmMode();
  if (mode !== "sandbox") {
    if (hmac.ok === false && headerValue(req, ["x-abdm-signature"])) {
      return { ok: false, status: hmac.status, error: hmac.error };
    }
    if (hmac.ok === true && hmac.matched === true) {
      return { ok: true, matched: true, via: "hmac" };
    }
    if (hmac.ok === false) return { ok: false, status: hmac.status, error: hmac.error };
    return { ok: false, status: 401, error: "X-ABDM-Signature is required" };
  }

  // Sandbox callbacks must present NHA headers and a gateway JWT. HMAC is stub/test only.

  const requestId = nhaRequestId(req);
  const timestamp = nhaTimestamp(req);
  const directTransfer = opts?.directTransfer === true;
  if (!directTransfer && !requestId) return { ok: false, status: 401, error: "Missing REQUEST-ID" };
  if (timestamp && !timestampWithinSkew(timestamp)) {
    return { ok: false, status: 401, error: "Missing or invalid TIMESTAMP" };
  }
  if (!directTransfer && !timestamp) {
    return { ok: false, status: 401, error: "Missing or invalid TIMESTAMP" };
  }

  const role = opts?.roleHeader || "either";
  const hip = nhaHipId(req);
  const hiu = nhaHiuId(req);
  if (!directTransfer) {
    if (role === "hip" && !hip) return { ok: false, status: 401, error: "Missing X-HIP-ID" };
    if (role === "hiu" && !hiu) return { ok: false, status: 401, error: "Missing X-HIU-ID" };
    if (role === "either" && !hip && !hiu) {
      return { ok: false, status: 401, error: "Missing X-HIP-ID or X-HIU-ID" };
    }
    const facilityId = nhaCallbackFacilityId(req);
    if (!facilityIsServed(facilityId)) {
      return { ok: false, status: 401, error: "Facility header does not name a facility we serve" };
    }
  }

  const token = nhaBearerToken(req);
  if (!token) return { ok: false, status: 401, error: "Missing gateway Authorization bearer token" };

  try {
    const verified = await verifyGatewayJwt(token, nhaCallbackFacilityId(req), opts?.allowPeerSession === true);
    if (!verified) return { ok: false, status: 401, error: "Invalid gateway Authorization token" };
  } catch {
    return { ok: false, status: 401, error: "Gateway token verification failed" };
  }

  if (opts?.answersOutbound) {
    const correlated = responseRequestId(req.body);
    if (!correlated || !hasAbdmOutboundRequestId(correlated)) {
      return { ok: false, status: 401, error: "Callback requestId does not match an outbound request" };
    }
  }

  return { ok: true, matched: true, via: "nha" };
}

/** Facility tenant for NHA callbacks. Session tenant is never used. */
export function nhaCallbackFacilityId(req: Request): string {
  return nhaHipId(req) || nhaHiuId(req) || headerValue(req, ["x-hrp-id", "X-HRP-ID"]);
}
