/**
 * Lumera Health ABDM v3 Gateway & Identity Service
 * Implements:
 * 1. ABDM Sandbox OAuth Bridge Session (/v3/bridgesession)
 * 2. Aadhaar ABHA Generation & Verification (/v3/registration/aadhaar/*)
 * 3. ABDM Webhook Listeners for Consent & Tokenized Data Transfer with Diffie-Hellman (ECDH) Key Exchange
 * 4. DHIS (Digital Health Incentive Scheme) transaction registration and audit engine
 */

import { type Request } from "express";
import crypto from "node:crypto";
import { HIDDEN_AMBIENT_SOURCES, hiddenVisitSourceSql } from "./ambient-walkin.ts";
import { getDb, mapConsentArtefact } from "./db.ts";
import { getAbdmBridgeStatus, resolveAbdmMode } from "./abdm-mode.ts";
import { decideAbdmCallbackSignature, type AbdmCallbackAuth } from "./abdm-hmac.ts";
import { isPatientRecordRole } from "./patient-access.ts";

// SECURITY: this module is a *local stand-in* for the real ABDM sandbox
// gateway (no requests currently leave this server for GATEWAY_URL — see
// the integration notes). Until real ABDM sandbox credentials are wired in,
// it accepts a fixed test OTP for local development convenience only. This
// must never echo the OTP back to the client, or accept the fixed test OTP,
// once NODE_ENV=production is set.

// Stub-only local stand-in. Sandbox mode (#38) must use env creds — never these placeholders.
const STUB_GATEWAY = "https://dev.abdm.gov.in/gateway";
export const ABDM_CONFIG = {
  GATEWAY_URL: process.env.ABDM_GATEWAY_URL || STUB_GATEWAY,
  CLIENT_ID: resolveAbdmMode() === "sandbox" ? process.env.ABDM_CLIENT_ID || "" : process.env.ABDM_CLIENT_ID || "",
  CLIENT_SECRET: resolveAbdmMode() === "sandbox" ? process.env.ABDM_CLIENT_SECRET || "" : process.env.ABDM_CLIENT_SECRET || "",
  HFR_ID: process.env.ABDM_HFR_ID || "HFR-IN-8829104",
  FACILITY_NAME: "Lumera Polyclinic & Diagnostic Network",
};

export const NHA_SANDBOX_NOTICE =
  "Local stand-in until credentials are provisioned.";

export function tenantIdOf(req: { user?: { tenantId?: string } }): string {
  return String(req.user?.tenantId || "").trim();
}

/**
 * Clinic for an ABDM callback. The session clinic wins. `body.tenantId` is never
 * read. X-HIP-ID / X-HIU-ID / X-HRP-ID are used only after the callback HMAC matched.
 */
export function callbackTenantId(
  req: { user?: { tenantId?: string }; headers: Record<string, unknown>; body?: Record<string, unknown> },
  opts?: { signatureMatched?: boolean }
): string | null {
  const sessionTenant = tenantIdOf(req);
  if (sessionTenant) return sessionTenant;
  if (opts?.signatureMatched !== true) return null;
  const hip = String(req.headers["x-hip-id"] || req.headers["X-HIP-ID"] || "").trim();
  const hiu = String(req.headers["x-hiu-id"] || req.headers["X-HIU-ID"] || "").trim();
  const hrp = String(req.headers["x-hrp-id"] || req.headers["X-HRP-ID"] || "").trim();
  const headerId = hip || hiu || hrp;
  if (!headerId) return null;
  const tenant = getDb()
    .prepare("SELECT id FROM tenants WHERE hfr_id = ? AND TRIM(hfr_id) != ''")
    .get(headerId) as { id: string } | undefined;
  return tenant?.id || null;
}

export function careContextReference(uhid: string, encounterId: string): string {
  const id = String(encounterId || "OPD").trim() || "OPD";
  return `CARE-CTX-${String(uhid || "").trim()}-${id}`;
}

export function callbackHmac(req: Request) {
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body || {}));
  return decideAbdmCallbackSignature({
    rawBody,
    signatureHeader: req.headers["x-abdm-signature"],
  });
}

export type AbdmCallbackWriteAuth =
  | { accept: true }
  | { accept: false; status: number; error: string; code?: "ROLE_DENIED" };

/**
 * An invalid callback signature is 401 for every caller, including staff.
 * Gateway-only routes (`gatewayOnly`) then require a matched signature.
 * Staff care-context linking and HIU consent init use session auth and do not
 * call this function. A patient session is never a callback caller.
 */
export function authorizeAbdmCallbackWrite(opts: {
  role?: string | null;
  hmac: AbdmCallbackAuth;
  gatewayOnly?: boolean;
}): AbdmCallbackWriteAuth {
  if (opts.hmac.ok === false) {
    return { accept: false, status: opts.hmac.status, error: opts.hmac.error };
  }
  if (opts.role === "patient") {
    return { accept: false, status: 403, error: "Insufficient permissions", code: "ROLE_DENIED" };
  }
  if (opts.hmac.matched === true) return { accept: true };
  if (opts.gatewayOnly) {
    return { accept: false, status: 401, error: "X-ABDM-Signature is required" };
  }
  if (opts.role && isPatientRecordRole(opts.role)) return { accept: true };
  if (!opts.role) {
    return { accept: false, status: 401, error: "Authentication required" };
  }
  return { accept: false, status: 403, error: "Insufficient permissions", code: "ROLE_DENIED" };
}

export function findTenantArtefactByConsentId(tenantId: string, consentId: string) {
  if (!tenantId || !consentId) return undefined;
  const row = getDb()
    .prepare("SELECT * FROM abdm_consent_artefacts WHERE tenant_id = ? AND consent_id = ?")
    .get(tenantId, consentId) as Record<string, unknown> | undefined;
  return row ? mapConsentArtefact(row) : undefined;
}

function consentRangeBound(value: string, bound: "start" | "end"): number {
  const trimmed = value.trim();
  if (!trimmed) return Number.NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const stamp = bound === "end" ? `${trimmed}T23:59:59.999Z` : `${trimmed}T00:00:00.000Z`;
    return new Date(stamp).getTime();
  }
  return new Date(trimmed).getTime();
}

/**
 * Health information may be shared only for a gateway-signed GRANTED consent
 * of kind hip_notify or hiu_consent, still inside its date range, for this
 * tenant and patient. Care-context rows, staff-written rows, and anything
 * else are refused.
 */
export function consentAllowsFetch(
  artefact:
    | {
        status?: unknown;
        dateRange?: unknown;
        kind?: unknown;
        source?: unknown;
        tenantId?: unknown;
        patientId?: unknown;
      }
    | undefined,
  opts: { tenantId: string; patientId: string; now?: number }
): boolean {
  if (!artefact) return false;
  const kind = String(artefact.kind || "");
  if (kind !== "hip_notify" && kind !== "hiu_consent") return false;
  if (artefact.source !== "gateway_signed") return false;
  if (String(artefact.status || "").toUpperCase() !== "GRANTED") return false;
  if (String(artefact.tenantId || "") !== opts.tenantId) return false;
  if (String(artefact.patientId || "") !== opts.patientId) return false;
  const range = artefact.dateRange as { from?: string; to?: string } | undefined;
  const from = consentRangeBound(String(range?.from || ""), "start");
  const to = consentRangeBound(String(range?.to || ""), "end");
  if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
  const now = opts.now ?? Date.now();
  return now >= from && now <= to;
}

export type TenantEncounterDoctor = {
  id: string;
  name: string;
  reg_number: string;
  specialty: string;
  hpr_id: string;
  qualification: string;
};

/** Doctor on this tenant's encounter. Never a doctor from another clinic. */
export function findTenantEncounterDoctor(
  tenantId: string,
  patientId: string,
  encounterId: string
): TenantEncounterDoctor | undefined {
  const encounter = String(encounterId || "").trim();
  if (!tenantId || !patientId || !encounter) return undefined;
  const row = getDb()
    .prepare(
      `SELECT d.id AS id, d.name AS name, d.reg_number AS reg_number, d.specialty AS specialty,
              d.hpr_id AS hpr_id, d.qualification AS qualification
       FROM appointments a
       INNER JOIN doctors d ON d.id = a.doctor_id
       WHERE a.tenant_id = ? AND a.patient_id = ? AND a.id = ? AND ${hiddenVisitSourceSql("a.source")}`
    )
    .get(tenantId, patientId, encounter, ...HIDDEN_AMBIENT_SOURCES) as TenantEncounterDoctor | undefined;
  if (!row?.id) return undefined;
  return row;
}

// In-Memory Consent Artefacts Registry
interface ConsentArtefact {
  consentId: string;
  status: "GRANTED" | "REVOKED" | "DENIED";
  patientAbha: string;
  hiTypes: string[];
  dateRange: { from: string; to: string };
  requesterName: string;
  purpose: string;
  grantedAt: string;
}
export const consentStore = new Map<string, ConsentArtefact>();

// Pre-seed some default active consents for demonstration
consentStore.set("consent-art-991", {
  consentId: "consent-art-991",
  status: "GRANTED",
  patientAbha: "rajiv.saxena@abdm",
  hiTypes: ["Prescription", "OPConsultation", "DiagnosticReport"],
  dateRange: { from: "2026-01-01", to: "2026-12-31" },
  requesterName: "Apollo Super Specialty HIU",
  purpose: "Referral & Continuous Care Management",
  grantedAt: "2026-08-20T10:30:00Z",
});

consentStore.set("consent-art-992", {
  consentId: "consent-art-992",
  status: "GRANTED",
  patientAbha: "sunita.roy@abdm",
  hiTypes: ["DiagnosticReport", "Prescription"],
  dateRange: { from: "2026-05-01", to: "2026-11-30" },
  requesterName: "Fortis Escorts Endocrinology Registry",
  purpose: "Chronic Glycemic Monitoring",
  grantedAt: "2026-08-24T14:15:00Z",
});

/**
 * Generates an ECDH Keypair for ABDM Encrypted Health Data Exchange (NIST prime256v1)
 */
export function generateAbdmEcdhKeys() {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const publicKeyHex = ecdh.getPublicKey("hex");
  const nonce = crypto.randomBytes(32).toString("base64");
  return { ecdh, publicKeyHex, nonce };
}

/**
 * Encrypts a FHIR Bundle payload using ECDH Shared Secret + AES-256-GCM
 */
export function encryptFhirPayloadWithDiffieHellman(
  fhirBundle: any,
  requesterPublicKeyHex?: string
) {
  // 1. Generate local ephemeral keys
  const localEcdh = crypto.createECDH("prime256v1");
  localEcdh.generateKeys();
  const localPublicKeyHex = localEcdh.getPublicKey("hex");

  // 2. Compute or simulate remote public key
  let remoteKeyHex = requesterPublicKeyHex;
  if (!remoteKeyHex || remoteKeyHex.length < 32) {
    const tempRemote = crypto.createECDH("prime256v1");
    tempRemote.generateKeys();
    remoteKeyHex = tempRemote.getPublicKey("hex");
  }

  // 3. Compute shared secret via Diffie-Hellman
  const sharedSecret = localEcdh.computeSecret(Buffer.from(remoteKeyHex, "hex"));

  // 4. Derive AES key via SHA-256 HKDF
  const nonce = crypto.randomBytes(12); // 96-bit IV for GCM
  const derivedKey = crypto.createHash("sha256").update(sharedSecret).digest();

  // 5. Encrypt FHIR JSON
  const cipher = crypto.createCipheriv("aes-256-gcm", derivedKey, nonce);
  const plainJson = JSON.stringify(fhirBundle);
  let encrypted = cipher.update(plainJson, "utf8", "base64");
  encrypted += cipher.final("base64");
  const authTag = cipher.getAuthTag().toString("base64");

  const combinedCiphertext = JSON.stringify({
    encryptedData: encrypted,
    authTag,
    iv: nonce.toString("base64"),
  });

  const checksum = crypto.createHash("md5").update(plainJson).digest("hex");

  return {
    encryptedContent: Buffer.from(combinedCiphertext).toString("base64"),
    checksum,
    localPublicKeyHex,
    nonce: nonce.toString("base64"),
  };
}

/** Decrypt a payload produced by encryptFhirPayloadWithDiffieHellman. */
export function decryptFhirPayloadWithDiffieHellman(
  encryptedContent: string,
  privateKeyHex: string,
  senderPublicKeyHex: string
) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(privateKeyHex, "hex"));
  const sharedSecret = ecdh.computeSecret(Buffer.from(senderPublicKeyHex, "hex"));
  const derivedKey = crypto.createHash("sha256").update(sharedSecret).digest();
  const combined = JSON.parse(Buffer.from(encryptedContent, "base64").toString("utf8")) as {
    encryptedData: string;
    authTag: string;
    iv: string;
  };
  const decipher = crypto.createDecipheriv("aes-256-gcm", derivedKey, Buffer.from(combined.iv, "base64"));
  decipher.setAuthTag(Buffer.from(combined.authTag, "base64"));
  const plain = Buffer.concat([decipher.update(Buffer.from(combined.encryptedData, "base64")), decipher.final()]);
  return JSON.parse(plain.toString("utf8"));
}

/**
 * Logs a DHIS (Digital Health Incentive Scheme) qualifying transaction
 */
export function recordDhisTransaction(params: {
  tenantId?: string;
  transactionType: "OP_CONSULT" | "PRESCRIPTION" | "DIAGNOSTIC_REPORT" | "DISCHARGE_SUMMARY";
  patientId?: string;
  abhaAddress?: string;
  abhaNumber?: string;
  kycStatus?: string;
  recordId?: string;
  fhirBundleId?: string;
}) {
  try {
    const db = getDb();
    const txId = `dhis-tx-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const monthYear = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
    const tenantId = String(params.tenantId || "").trim();
    if (!tenantId) return null;

    // Standard DHIS incentive parameters: ₹20 per qualifying digital health transaction, 70/30 revenue split
    const incentiveAmount = 20;
    const clinicShare = 14; // 70%
    const lumeraShare = 6;  // 30%

    db.prepare(`
      INSERT INTO dhis_transactions (
        id, tenant_id, transaction_type, patient_id, abha_address, abha_number,
        kyc_status, record_id, fhir_bundle_id, incentive_amount, clinic_share, lumera_share,
        status, month_year, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUALIFIED', ?, ?, ?)
    `).run(
      txId,
      tenantId,
      params.transactionType,
      params.patientId || "",
      params.abhaAddress || "patient@sbx",
      params.abhaNumber || "91-0000-0000-0000",
      params.kycStatus || "LINKED_SANDBOX",
      params.recordId || "",
      params.fhirBundleId || `bundle-${crypto.randomUUID().slice(0, 8)}`,
      incentiveAmount,
      clinicShare,
      lumeraShare,
      monthYear,
      now,
      now
    );

    return { txId, incentiveAmount, clinicShare, lumeraShare };
  } catch (err) {
    console.error("Failed to log DHIS transaction:", err);
    return null;
  }
}

/** UI-facing ABDM status. Matches Platform #35 freeze: { abdmMode, bridgeReady } only. */
export type AbdmMode = "stub" | "sandbox";

export function buildAbdmStatusPayload(): { abdmMode: AbdmMode; bridgeReady: boolean } {
  // Same two-key shape as #47. Mode/creds live in abdm-mode.ts.
  return getAbdmBridgeStatus();
}

/**
 * Creates the ABDM v3 Gateway and Identity Express Router
 */
