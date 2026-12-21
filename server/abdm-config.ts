/**
 * ABDM environment readers. Values come from process.env only — never hardcoded secrets.
 * Stub mode does not require live NHA URLs. Sandbox outbound reads these at call time.
 */

import { isPlaceholderAbdmSecret, resolveAbdmMode } from "./abdm-mode.ts";

export const DEFAULT_SANDBOX_GATEWAY_URL = "https://dev.abdm.gov.in/gateway";
export const DEFAULT_SANDBOX_ABHA_BASE_URL = "https://abhasbx.abdm.gov.in/abha/api/v3";
export const DEFAULT_SANDBOX_CM_ID = "sbx";
export const ABDM_CALLBACK_PATH = "/api/abdm/callback";

function trimEnv(env: NodeJS.ProcessEnv, name: string): string {
  return String(env[name] || "").trim();
}

export function readAbdmClientId(env: NodeJS.ProcessEnv = process.env): string {
  const value = trimEnv(env, "ABDM_CLIENT_ID");
  return isPlaceholderAbdmSecret(value) ? "" : value;
}

export function readAbdmClientSecret(env: NodeJS.ProcessEnv = process.env): string {
  const value = trimEnv(env, "ABDM_CLIENT_SECRET");
  return isPlaceholderAbdmSecret(value) ? "" : value;
}

export function readAbdmGatewayUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value = trimEnv(env, "ABDM_GATEWAY_URL").replace(/\/$/, "");
  if (value) return value;
  return resolveAbdmMode(env) === "sandbox" ? DEFAULT_SANDBOX_GATEWAY_URL : "";
}

export function readAbdmAbhaBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value = trimEnv(env, "ABDM_ABHA_BASE_URL").replace(/\/$/, "");
  if (value) return value;
  return DEFAULT_SANDBOX_ABHA_BASE_URL;
}

export function readAbdmCmId(env: NodeJS.ProcessEnv = process.env): string {
  return trimEnv(env, "ABDM_X_CM_ID") || DEFAULT_SANDBOX_CM_ID;
}

export function readAbdmHipId(env: NodeJS.ProcessEnv = process.env): string {
  return trimEnv(env, "ABDM_HIP_ID") || trimEnv(env, "ABDM_HFR_ID");
}

export function readAbdmHiuId(env: NodeJS.ProcessEnv = process.env): string {
  return trimEnv(env, "ABDM_HIU_ID") || readAbdmHipId(env);
}

/** Optional exact issuer override. When unset, callback JWTs must be issued by the configured gateway host. */
export function readAbdmJwtIssuer(env: NodeJS.ProcessEnv = process.env): string {
  return trimEnv(env, "ABDM_JWT_EXPECTED_ISS").replace(/\/$/, "");
}

/** Gateway host origin, e.g. https://dev.abdm.gov.in from https://dev.abdm.gov.in/gateway. */
export function abdmGatewayOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const raw = readAbdmGatewayUrl(env) || DEFAULT_SANDBOX_GATEWAY_URL;
  try {
    return new URL(raw).origin;
  } catch {
    return "https://dev.abdm.gov.in";
  }
}

/**
 * HIE-CM v3 base. Session, HIP, HIU, and certs live under `{origin}/api/hiecm`.
 * An explicit ABDM_HIECM_BASE_URL wins. A gateway URL that already contains
 * `/api/hiecm` is used as-is.
 */
export function abdmHiecmBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = trimEnv(env, "ABDM_HIECM_BASE_URL").replace(/\/$/, "");
  if (explicit) return explicit;
  const gateway = readAbdmGatewayUrl(env);
  if (/\/api\/hiecm(?:\/|$)/i.test(gateway)) {
    return gateway.replace(/\/gateway\/v3\/?$/i, "").replace(/\/$/, "");
  }
  return `${abdmGatewayOrigin(env)}/api/hiecm`;
}

export function abdmSessionsUrl(env: NodeJS.ProcessEnv = process.env): string {
  return `${abdmHiecmBaseUrl(env)}/gateway/v3/sessions`;
}

export function abdmV05SessionsUrl(env: NodeJS.ProcessEnv = process.env): string {
  const gateway = readAbdmGatewayUrl(env) || DEFAULT_SANDBOX_GATEWAY_URL;
  if (/\/gateway$/i.test(gateway)) return `${gateway}/v0.5/sessions`;
  return `${abdmGatewayOrigin(env)}/gateway/v0.5/sessions`;
}

export function abdmCertsUrls(env: NodeJS.ProcessEnv = process.env): string[] {
  const origin = abdmGatewayOrigin(env);
  return [`${abdmHiecmBaseUrl(env)}/gateway/v3/certs`, `${origin}/gateway/v0.5/certs`];
}

export function abdmCallbackPublicUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = trimEnv(env, "ABDM_CALLBACK_URL").replace(/\/$/, "");
  if (explicit) return explicit;
  const appUrl = trimEnv(env, "APP_URL").replace(/\/$/, "");
  if (appUrl) return `${appUrl}${ABDM_CALLBACK_PATH}`;
  return ABDM_CALLBACK_PATH;
}

export function isAbdmCallbackPath(path: string): boolean {
  const p = String(path || "").split("?")[0];
  const clean = p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p;
  return clean === ABDM_CALLBACK_PATH || clean.startsWith(`${ABDM_CALLBACK_PATH}/`);
}
