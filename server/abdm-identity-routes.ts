/**
 * ABDM identity, DHIS, and FHIR sample routes.
 * Extracted from server/abdm.ts so GitHub MCP can upload without truncating the gateway.
 */
import { type NextFunction, type Request, type Response, type Router } from "express";
import crypto from "node:crypto";
import { getDb, writeAudit } from "./db.ts";
import { allowOtpEcho, CLINICIAN_ROLES, isPlatformAdminRole, requireAuth, requireRole } from "./auth.ts";
import { denyUnlessPatientRecordRole, isPatientRecordRole } from "./patient-access.ts";
import { sendOtpLimited } from "./otp-attempt.ts";
import { consumeHashedOtpAttempt, otpSubjectKey, requestClientIp } from "./otp-rate-limit.ts";
import { rejectProductionSimulator } from "./meta-security.ts";
import { assertAbdmSandboxCreds, isAbdmPlaceholderRegistryMode, resolveAbdmMode } from "./abdm-mode.ts";
import {
  enrolAbhaByAadhaar,
  fetchAbhaProfile,
  getAbdmGatewaySession,
  requestAbhaAadhaarOtp,
  searchAbhaByMobile,
} from "./abdm-sandbox-client.ts";
import { maskedLast4 } from "./mask-last4.ts";
import { formatAbdmRegistryLabel } from "../src/lib/abdmRegistryLabel.ts";
import { formatINR } from "../src/lib/currency.ts";
import {
  createPrescriptionBundle,
  createOPConsultBundle,
  createDiagnosticReportBundle,
  type PatientContext,
  type DoctorContext,
  type TenantContext,
} from "./fhir.ts";
import {
  ABDM_CONFIG,
  NHA_SANDBOX_NOTICE,
  tenantIdOf,
  recordDhisTransaction,
  buildAbdmStatusPayload,
  callbackHmac,
} from "./abdm-internal.ts";

// In-Memory ABDM Token Cache
interface AbdmSession {
  accessToken: string;
  expiresAt: number;
  tokenType: string;
}
const cachedSessions = new Map<string, AbdmSession>();

// In-Memory Aadhaar OTP Session Cache for Sandbox Flow
interface AadhaarOtpSession {
  txnId: string;
  aadhaarHmac: string;
  last4: string;
  otp: string;
  expiresAt: number;
  name: string;
  gender: string;
  dob: string;
  mobile: string;
  pincode: string;
  address: string;
  tenantId: string;
  abhaNumber: string;
  sandbox?: boolean;
  abhaToken?: string;
}

/** Fixed stub handset. Never built from Aadhaar digits. */
const STUB_AADHAAR_MOBILE = "+91 70000 11111";

function aadhaarHashSecret(): string | null {
  const configured = String(process.env.AADHAAR_HASH_KEY || "").trim();
  if (configured) return configured;
  const production = process.env.NODE_ENV === "production";
  const stub = resolveAbdmMode() === "stub";
  if (production || !stub) return null;
  return "stub-only-aadhaar-hash-key";
}

/** HMAC under AADHAAR_HASH_KEY. Null when the key must fail closed. */
function aadhaarMac(message: string): string | null {
  const secret = aadhaarHashSecret();
  if (!secret) return null;
  return crypto.createHmac("sha256", secret).update(message).digest("hex");
}

function stubAbhaNumber(cleanAadhaar: string): string {
  const windows = new Set<string>();
  for (let i = 0; i <= cleanAadhaar.length - 6; i += 1) windows.add(cleanAadhaar.slice(i, i + 6));
  for (let attempt = 0; attempt < 12; attempt += 1) {
    let body = "";
    while (body.length < 12) body += crypto.randomInt(0, 1_000_000_000).toString().padStart(9, "0");
    body = body.slice(0, 12);
    const digits = `91${body}`;
    if ([...windows].some((window) => digits.includes(window))) continue;
    return `91-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
  }
  return "91-0101-0101-0101";
}
const otpSessions = new Map<string, AadhaarOtpSession>();

type AadhaarOtpTestFault = { phase: "generate" | "verify"; message: string };
let aadhaarOtpTestFault: AadhaarOtpTestFault | null = null;

/** Test-only snapshot. No-op unless NODE_ENV is test. */
export function readAadhaarOtpSessionForTests(txnId: string): Readonly<AadhaarOtpSession> | undefined {
  if (process.env.NODE_ENV !== "test") return undefined;
  const session = otpSessions.get(txnId);
  return session ? { ...session } : undefined;
}

/** Test-only. No-op unless NODE_ENV is test. */
export function setAadhaarOtpTestFault(fault: AadhaarOtpTestFault | null): void {
  if (process.env.NODE_ENV !== "test") return;
  aadhaarOtpTestFault = fault;
}

function raiseAadhaarOtpTestFault(phase: AadhaarOtpTestFault["phase"]): void {
  if (process.env.NODE_ENV !== "test") return;
  if (aadhaarOtpTestFault?.phase !== phase) return;
  const message = aadhaarOtpTestFault.message;
  aadhaarOtpTestFault = null;
  throw new Error(message);
}

/** Clinic staff may read the meter. Patients are 403. Anonymous is 401 via requireAuth. */
const dhisOverviewGuards = [requireAuth, requireRole(...CLINICIAN_ROLES)] as const;

/** Sample bundles are patient-record staff only. Patients and super_admin are 403. Anonymous is 401 via requireAuth. */
function requireFhirSampleStaff(req: Request, res: Response, next: NextFunction) {
  if (!isPatientRecordRole(req.user?.role)) {
    res.status(403).json({ error: "Insufficient permissions" });
    return;
  }
  next();
}

const fhirSampleGuards = [requireAuth, requireFhirSampleStaff] as const;

/** Obviously fake identity. This route must not read the patients or doctors tables. */
const FHIR_SAMPLE_PATIENT: PatientContext = {
  id: "sample-patient",
  uhid: "SAMPLE-UHID-0000",
  name: "Fictional Sample Patient",
  gender: "Unknown",
  age: 40,
  phone: "0000000000",
  abhaNumber: "00-0000-0000-0000",
  abhaAddress: "sample.patient@abdm",
  kycStatus: "LINKED_SANDBOX",
};

const FHIR_SAMPLE_DOCTOR: DoctorContext = {
  id: "sample-doctor",
  name: "Dr. Fictional Sample",
  regNumber: "SAMPLE-REG-0000",
  specialty: "Sample Specialty",
  hprId: "HPR-SAMPLE-0000",
  qualification: "SAMPLE",
};

/** Patient-record staff only. No login is 401. Patient and super_admin are 403. */
function requirePatientRecordRole(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (!isPatientRecordRole(req.user.role)) {
    res.status(403).json({ error: "Insufficient permissions" });
    return;
  }
  next();
}

const aadhaarOtpGuards = [requireAuth, requirePatientRecordRole] as const;

/** Bridge session is server-internal: a matched ABDM HMAC, or a super/clinic admin. */
const BRIDGE_ADMIN_ROLES = ["super_admin", "polyclinic_admin", "CLINIC_ADMIN"] as const;

function bridgeSessionGuard(req: Request, res: Response, next: NextFunction) {
  const decision = callbackHmac(req);
  if (decision.ok && decision.matched) return next();
  if (!req.user) return res.status(401).json({ error: "Authentication required" });
  const role = String(req.user.role || "");
  const allowed = (BRIDGE_ADMIN_ROLES as readonly string[]).includes(role) || isPlatformAdminRole(role);
  if (!allowed) return res.status(403).json({ error: "Insufficient permissions" });
  next();
}

/** 429 when the shared OTP window is exhausted. Generate also honors the send cooldown. */
function rejectAadhaarOtpLimit(req: Request, res: Response, bucketKey: string, enforceCooldown: boolean): boolean {
  const decision = consumeHashedOtpAttempt(
    bucketKey,
    requestClientIp(req),
    otpSubjectKey({ userId: req.user?.id, email: req.user?.email, phone: req.user?.phone || "" })
  );
  if (!decision.ok) {
    sendOtpLimited(res, decision.retryAfterSec);
    return true;
  }
  if (enforceCooldown && decision.targetCooldown) {
    sendOtpLimited(res, decision.retryAfterSec || 1);
    return true;
  }
  return false;
}

/** Simulate writes a ledger row. Clinic-admin desk and super_admin only, and only outside production. */
const DHIS_SIMULATE_ROLES = ["super_admin", "polyclinic_admin", "CLINIC_ADMIN"] as const;
const dhisSimulateGuards = [
  requireAuth,
  requireRole(...DHIS_SIMULATE_ROLES),
  rejectProductionSimulator,
] as const;

function claimStrings(value: unknown): string[] {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => claimStrings(item));
  return [];
}

/** Identity stubs and DHIS reads/writes use the session clinic. A foreign tenant claim is rejected. */
function sessionClinicTenant(req: Request, res: Response): string | null {
  const sessionTenant = tenantIdOf(req);
  const body =
    req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
  const claims = [
    ...claimStrings(body.tenantId),
    ...claimStrings(body.tenant_id),
    ...claimStrings(req.query?.tenantId),
    ...claimStrings(req.query?.tenant_id),
    ...claimStrings(req.headers["x-tenant-id"]),
  ];
  if (claims.some((claim) => claim !== sessionTenant)) {
    res.status(403).json({ error: "Forbidden" });
    return null;
  }
  if (!sessionTenant) {
    res.status(403).json({ error: "No clinic tenant is linked to this account." });
    return null;
  }
  return sessionTenant;
}


export function registerAbdmIdentityRoutes(router: Router): void {
  // -------------------------------------------------------------
  // 1. ABDM V3 GATEWAY BRIDGE SESSION (/v3/bridgesession)
  // -------------------------------------------------------------
  const handleBridgeSession = async (req: Request, res: Response) => {
    const hmac = callbackHmac(req);
    const tenantId = hmac.ok && hmac.matched ? "abdm-gateway" : sessionClinicTenant(req, res);
    if (!tenantId) return;
    try {
      const clientId = req.body?.clientId || req.headers["x-client-id"] || ABDM_CONFIG.CLIENT_ID;
      const clientSecret = req.body?.clientSecret || req.headers["x-client-secret"] || ABDM_CONFIG.CLIENT_SECRET;

      if (resolveAbdmMode() === "sandbox") {
        assertAbdmSandboxCreds();
        const session = await getAbdmGatewaySession();
        writeAudit(getDb(), req.user?.id || null, req.user?.name || "ABDM Service", "ABDM_OAUTH_TOKEN_EXCHANGED", `Client: ${clientId}; tenant: ${tenantId}`);
        return res.json({
          accessToken: session.accessToken,
          expiresIn: Math.floor((session.expiresAt - Date.now()) / 1000),
          tokenType: session.tokenType,
          hfrId: ABDM_CONFIG.HFR_ID,
          hfrLabel: formatAbdmRegistryLabel("HFR", ABDM_CONFIG.HFR_ID, isAbdmPlaceholderRegistryMode()),
          registryIdsPlaceholder: isAbdmPlaceholderRegistryMode(),
          facilityName: ABDM_CONFIG.FACILITY_NAME,
          abdmMode: buildAbdmStatusPayload().abdmMode,
          gatewayUrl: ABDM_CONFIG.GATEWAY_URL,
        });
      }

      // Check cache for this clinic only
      const cachedSession = cachedSessions.get(tenantId);
      if (cachedSession && cachedSession.expiresAt > Date.now() + 60000) {
        return res.json({
          accessToken: cachedSession.accessToken,
          expiresIn: Math.floor((cachedSession.expiresAt - Date.now()) / 1000),
          tokenType: cachedSession.tokenType,
          hfrId: ABDM_CONFIG.HFR_ID,
          hfrLabel: formatAbdmRegistryLabel("HFR", ABDM_CONFIG.HFR_ID, isAbdmPlaceholderRegistryMode()),
          registryIdsPlaceholder: isAbdmPlaceholderRegistryMode(),
          gatewayUrl: ABDM_CONFIG.GATEWAY_URL,
          cached: true,
        });
      }

      // Generate session token (local stub)
      const expiresIn = 1800; // 30 minutes
      const accessToken = `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.abdm_sbx_${crypto.randomUUID().replace(/-/g, "")}.${Date.now()}`;

      cachedSessions.set(tenantId, {
        accessToken,
        expiresAt: Date.now() + expiresIn * 1000,
        tokenType: "Bearer",
      });

      writeAudit(getDb(), req.user?.id || null, req.user?.name || "ABDM Service", "ABDM_OAUTH_TOKEN_EXCHANGED", `Client: ${clientId}; tenant: ${tenantId}`);

      res.json({
        accessToken,
        expiresIn,
        tokenType: "Bearer",
        hfrId: ABDM_CONFIG.HFR_ID,
        hfrLabel: formatAbdmRegistryLabel("HFR", ABDM_CONFIG.HFR_ID, isAbdmPlaceholderRegistryMode()),
        registryIdsPlaceholder: isAbdmPlaceholderRegistryMode(),
        facilityName: ABDM_CONFIG.FACILITY_NAME,
        abdmMode: buildAbdmStatusPayload().abdmMode,
        gatewayUrl: ABDM_CONFIG.GATEWAY_URL,
      });
    } catch (err: any) {
      res.status(500).json({ error: "ABDM Gateway Bridge Session error: " + err.message });
    }
  };

  router.post(["/v3/bridgesession", "/bridgesession", "/v3/sessions", "/sessions"], bridgeSessionGuard, (req, res, next) => {
    Promise.resolve(handleBridgeSession(req, res)).catch(next);
  });

  // Status check — exactly { abdmMode, bridgeReady } (#47 / #38 freeze).
  router.get("/status", (_req, res) => {
    res.json(buildAbdmStatusPayload());
  });

  // -------------------------------------------------------------
  // 2. AADHAAR ABHA GENERATION & VERIFICATION WORKFLOWS
  // -------------------------------------------------------------

  // Step 1: Generate Aadhaar OTP (/v3/registration/aadhaar/generateOtp)
  const handleGenerateAadhaarOtp = async (req: Request, res: Response) => {
    const tenantId = sessionClinicTenant(req, res);
    if (!tenantId) return;
    try {
      raiseAadhaarOtpTestFault("generate");
      const { aadhaar } = req.body;
      const cleanAadhaar = (aadhaar || "").replace(/\D/g, "");

      if (cleanAadhaar.length !== 12) {
        return res.status(400).json({
          error: "Invalid Aadhaar number. Must be a 12-digit number.",
        });
      }
      const aadhaarHmac = aadhaarMac(cleanAadhaar);
      if (!aadhaarHmac) {
        return res.status(503).json({ error: "Aadhaar OTP is unavailable" });
      }
      if (rejectAadhaarOtpLimit(req, res, aadhaarHmac, true)) return;

      if (resolveAbdmMode() === "sandbox") {
        assertAbdmSandboxCreds();
        const nha = await requestAbhaAadhaarOtp(cleanAadhaar);
        otpSessions.set(nha.txnId, {
          txnId: nha.txnId,
          aadhaarHmac,
          last4: cleanAadhaar.slice(-4),
          otp: "",
          expiresAt: Date.now() + 10 * 60 * 1000,
          name: "",
          gender: "",
          dob: "",
          mobile: "",
          pincode: "",
          address: "",
          tenantId,
          abhaNumber: "",
          sandbox: true,
        });
        writeAudit(
          getDb(),
          req.user?.id || null,
          req.user?.name || "Reception Desk",
          "ABDM_AADHAAR_OTP_GENERATED",
          `tenant: ${tenantId}; aadhaar: ${maskedLast4(cleanAadhaar.slice(-4))}`
        );
        return res.json({
          txnId: nha.txnId,
          message: nha.message,
          expiresInSeconds: 600,
          abdmMode: "sandbox",
          sandboxNotice: NHA_SANDBOX_NOTICE,
        });
      }

      const txnId = `txn-abdm-${crypto.randomUUID().slice(0, 8)}`;
      const testOtp = "123456"; // Standard ABDM Sandbox OTP
      const lastFour = cleanAadhaar.slice(-4);

      // Deterministic demo name based on last digits for testing variety
      const demoNames: Record<string, { name: string; gender: string; dob: string; mobile: string }> = {
        "5678": { name: "Rajiv Saxena", gender: "M", dob: "1982-04-12", mobile: "+91 98234 55667" },
        "4456": { name: "Priyanka Mukherjee", gender: "F", dob: "1974-09-21", mobile: "+91 98311 44556" },
        "3456": { name: "Sunita Roy", gender: "F", dob: "1978-06-18", mobile: "+91 98301 23456" },
        "5432": { name: "Rohan Deshmukh", gender: "M", dob: "1994-11-05", mobile: "+91 98200 45678" },
      };

      const matched = demoNames[lastFour] || {
        name: "Abhinav Sharma",
        gender: "M",
        dob: "1988-08-14",
        mobile: STUB_AADHAAR_MOBILE,
      };

      otpSessions.set(txnId, {
        txnId,
        aadhaarHmac,
        last4: lastFour,
        otp: testOtp,
        expiresAt: Date.now() + 10 * 60 * 1000,
        name: matched.name,
        gender: matched.gender,
        dob: matched.dob,
        mobile: matched.mobile,
        pincode: "560066",
        address: "E-104, Palm Meadows, Whitefield, Bengaluru, Karnataka",
        tenantId,
        abhaNumber: stubAbhaNumber(cleanAadhaar),
      });

      const abdmMode = resolveAbdmMode();
      writeAudit(
        getDb(),
        req.user?.id || null,
        req.user?.name || "Reception Desk",
        "ABDM_AADHAAR_OTP_GENERATED",
        `tenant: ${tenantId}; aadhaar: ${maskedLast4(lastFour)}`
      );
      res.json({
        txnId,
        message: `OTP sent successfully to Aadhaar-registered mobile ending in ******${matched.mobile.replace(/\D/g, "").slice(-4)}`,
        // Stub-only echo when allowOtpEcho(); never in production or sandbox.
        testOtp: allowOtpEcho() && abdmMode === "stub" ? "123456" : undefined,
        expiresInSeconds: 600,
        abdmMode,
        sandboxNotice: NHA_SANDBOX_NOTICE,
      });
    } catch (err) {
      const status = typeof err === "object" && err && "status" in err ? Number((err as { status: number }).status) : 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: "Failed to generate Aadhaar OTP" });
    }
  };

  router.post(["/v3/registration/aadhaar/generateOtp", "/registration/aadhaar/generateOtp", "/aadhaar/generate-otp"], ...aadhaarOtpGuards, (req, res, next) => {
    Promise.resolve(handleGenerateAadhaarOtp(req, res)).catch(next);
  });

  // Step 2: Verify Aadhaar OTP (/v3/registration/aadhaar/verifyOTP)
  const handleVerifyAadhaarOtp = async (req: Request, res: Response) => {
    const tenantId = sessionClinicTenant(req, res);
    if (!tenantId) return;
    try {
      raiseAadhaarOtpTestFault("verify");
      const { txnId, otp } = req.body;

      if (!txnId || !otp) {
        return res.status(400).json({ error: "Both txnId and otp are required" });
      }

      const session = otpSessions.get(String(txnId));
      const bucketKey =
        session && session.tenantId === tenantId ? session.aadhaarHmac : aadhaarMac(String(txnId));
      if (!bucketKey) {
        return res.status(503).json({ error: "Aadhaar OTP is unavailable" });
      }
      if (rejectAadhaarOtpLimit(req, res, bucketKey, false)) return;
      if (!session || session.tenantId !== tenantId) {
        return res.status(400).json({ error: "Transaction session expired or invalid. Please request a new OTP." });
      }

      if (session.sandbox || resolveAbdmMode() === "sandbox") {
        assertAbdmSandboxCreds();
        const enrolled = await enrolAbhaByAadhaar({
          txnId: String(txnId),
          otp: String(otp),
          mobile: String(req.body?.mobile || session.mobile || ""),
        });
        const profile = (enrolled.ABHAProfile || enrolled.abhaProfile || enrolled) as Record<string, unknown>;
        const tokens = (enrolled.tokens || {}) as Record<string, unknown>;
        const abhaToken = String(tokens.token || "").trim();
        let account: Record<string, unknown> = {};
        if (abhaToken) {
          try {
            account = await fetchAbhaProfile(abhaToken);
          } catch {
            account = {};
          }
        }
        const abhaNumber = String(account.ABHANumber || profile.ABHANumber || profile.abhaNumber || "").trim();
        const abhaAddress = String(
          account.preferredAbhaAddress || profile.phrAddress || profile.preferredAbhaAddress || ""
        ).trim();
        writeAudit(
          getDb(),
          req.user?.id || null,
          req.user?.name || "Reception Desk",
          "ABHA OTP matched",
          `tenant: ${tenantId}; aadhaar: ${maskedLast4(session.last4)}; mode:'sandbox'`
        );
        return res.json({
          success: true,
          abdmMode: "sandbox",
          abhaNumber,
          abhaAddress,
          kycStatus: "LINKED_SANDBOX",
          profile: {
            name: String(account.name || profile.name || `${profile.firstName || ""} ${profile.lastName || ""}`).trim(),
            gender: String(account.gender || profile.gender || ""),
            dob: String(account.dob || profile.dob || ""),
            mobile: String(account.mobile || profile.mobile || ""),
            address: String(account.address || profile.address || ""),
            pincode: String(account.pincode || profile.pinCode || profile.pincode || ""),
          },
          sandboxNotice: NHA_SANDBOX_NOTICE,
        });
      }

      const allowFixedTestOtp = allowOtpEcho() && otp === "123456";
      if (otp !== session.otp && !allowFixedTestOtp) {
        return res.status(400).json({
          error: allowOtpEcho() ? "Incorrect OTP. Use 123456 in local Sandbox mode." : "Incorrect OTP.",
        });
      }

      const cleanName = session.name.toLowerCase().replace(/[^a-z]/g, ".");
      const abhaAddress = `${cleanName}@sbx`;

      writeAudit(
        getDb(),
        req.user?.id || null,
        req.user?.name || "Reception Desk",
        "ABHA OTP matched",
        `tenant: ${tenantId}; aadhaar: ${maskedLast4(session.last4)}; mode:'${resolveAbdmMode()}'`
      );

      res.json({
        success: true,
        abdmMode: resolveAbdmMode(),
        abhaNumber: session.abhaNumber,
        abhaAddress,
        kycStatus: "LINKED_SANDBOX",
        profile: {
          name: session.name,
          gender: session.gender,
          dob: session.dob,
          mobile: session.mobile,
          address: session.address,
          pincode: session.pincode,
        },
        sandboxNotice: NHA_SANDBOX_NOTICE,
      });
    } catch (err) {
      const status = typeof err === "object" && err && "status" in err ? Number((err as { status: number }).status) : 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: "Failed to verify Aadhaar OTP" });
    }
  };

  router.post(["/v3/registration/aadhaar/verifyOTP", "/registration/aadhaar/verifyOTP", "/aadhaar/verify-otp"], ...aadhaarOtpGuards, (req, res, next) => {
    Promise.resolve(handleVerifyAadhaarOtp(req, res)).catch(next);
  });

  // Search by ABHA — tenant-scoped; do not invent a profile when missing.
  router.post(["/v3/search/searchByAbha", "/search/searchByAbha", "/v3/search/searchByMobile", "/search/searchByMobile"], requireAuth, (req, res, next) => {
    Promise.resolve(handleSearchAbha(req, res)).catch(next);
  });

  const handleSearchAbha = async (req: Request, res: Response) => {
    if (!denyUnlessPatientRecordRole(req, res)) return;
    const tenantId = tenantIdOf(req);
    const needle = String(req.body?.abhaAddress || req.body?.abhaNumber || req.body?.mobile || "").trim();
    if (!tenantId || !needle) {
      return res.json({ found: false, abdmMode: resolveAbdmMode() });
    }
    const row = getDb()
      .prepare(
        `SELECT * FROM patients
         WHERE tenant_id = ? AND (abha_address = ? OR abha_number = ? OR phone = ?)
         LIMIT 1`
      )
      .get(tenantId, needle, needle, needle) as Record<string, unknown> | undefined;
    if (!row) {
      if (resolveAbdmMode() === "sandbox" && req.body?.mobile) {
        try {
          assertAbdmSandboxCreds();
          const remote = await searchAbhaByMobile(String(req.body.mobile));
          return res.json({
            found: Array.isArray((remote as { ABHA?: unknown }).ABHA) || Array.isArray(remote.data),
            abdmMode: "sandbox",
            remote,
            sandboxNotice: NHA_SANDBOX_NOTICE,
          });
        } catch (err) {
          const status = typeof err === "object" && err && "status" in err ? Number((err as { status: number }).status) : 502;
          return res.status(status).json({ error: "ABHA search failed", abdmMode: "sandbox" });
        }
      }
      return res.json({ found: false, abdmMode: resolveAbdmMode() });
    }
    res.json({
      found: true,
      abdmMode: resolveAbdmMode(),
      kycStatus: "LINKED_SANDBOX",
      profile: {
        name: row.name,
        gender: row.gender,
        dob: "",
        mobile: row.phone,
        address: row.address,
        pincode: "",
        abhaNumber: row.abha_number,
        abhaAddress: row.abha_address,
      },
      sandboxNotice: NHA_SANDBOX_NOTICE,
    });
  };

  // QR share — return profile fields only; Platform link-abha is the SoT write.
  router.post(["/v3/profile/share", "/profile/share"], requireAuth, requirePatientRecordRole, (req, res) => {
    try {
      const { qrPayload } = req.body;
      let parsed: Record<string, unknown> = {};
      try {
        parsed = typeof qrPayload === "string" ? JSON.parse(qrPayload) : qrPayload || {};
      } catch {
        parsed = {};
      }
      const abhaNumber = String(parsed.hidn || parsed.abhaNumber || "");
      const abhaAddress = String(parsed.hid || parsed.abhaAddress || "");
      res.json({
        success: true,
        abdmMode: resolveAbdmMode(),
        abhaNumber,
        abhaAddress,
        kycStatus: "LINKED_SANDBOX",
        profile: {
          name: String(parsed.name || ""),
          gender: String(parsed.gender || ""),
          dob: String(parsed.dob || ""),
          mobile: String(parsed.mobile || ""),
          address: String(parsed.address || ""),
          pincode: String(parsed.pincode || ""),
        },
        sandboxNotice: NHA_SANDBOX_NOTICE,
      });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to process ABDM QR Profile Share: " + err.message });
    }
  });

  // -------------------------------------------------------------
  // 3. HIP/HIU freeze paths are registered after DHIS/FHIR sample routes.
  //    /hiu/consent-requests and /hip/data-notification stay as aliases.
  // -------------------------------------------------------------

  // -------------------------------------------------------------
  // 4. DHIS INCENTIVE TRACKER & AUDIT ENGINE
  // -------------------------------------------------------------
  router.get("/dhis/overview", ...dhisOverviewGuards, (req, res) => {
    const tenantId = sessionClinicTenant(req, res);
    if (!tenantId) return;
    try {
      const db = getDb();
      const currentMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;

      // Get count of transactions for current month
      const countRow = db.prepare(`
        SELECT COUNT(*) as count 
        FROM dhis_transactions 
        WHERE month_year = ? AND status = 'QUALIFIED' AND tenant_id = ?
      `).get(currentMonth, tenantId) as { count: number };

      const transactionsCount = countRow?.count || 0;
      const threshold = 100;
      const thresholdReached = transactionsCount >= threshold;

      // Incentive calculations: ₹20 per qualifying digital health record
      const totalIncentiveEarned = transactionsCount * 20;
      const clinicShare = transactionsCount * 14; // 70%
      const lumeraShare = transactionsCount * 6;  // 30%

      // Breakdown by transaction type
      const breakdownRows = db.prepare(`
        SELECT transaction_type, COUNT(*) as c 
        FROM dhis_transactions 
        WHERE month_year = ? AND status = 'QUALIFIED' AND tenant_id = ?
        GROUP BY transaction_type
      `).all(currentMonth, tenantId) as Array<{ transaction_type: string; c: number }>;

      const breakdown: Record<string, number> = {
        OP_CONSULT: 0,
        PRESCRIPTION: 0,
        DIAGNOSTIC_REPORT: 0,
        DISCHARGE_SUMMARY: 0,
      };
      for (const row of breakdownRows) {
        if (row.transaction_type in breakdown) {
          breakdown[row.transaction_type] = row.c;
        }
      }

      // Recent 20 transactions
      const recentTransactions = db.prepare(`
        SELECT id, transaction_type, abha_address, abha_number, kyc_status, fhir_bundle_id, incentive_amount, clinic_share, lumera_share, created_at
        FROM dhis_transactions
        WHERE month_year = ? AND tenant_id = ?
        ORDER BY created_at DESC
        LIMIT 20
      `).all(currentMonth, tenantId);

      // KYC count in patients table
      const kycRow = db.prepare(`
        SELECT COUNT(*) as c FROM patients WHERE kyc_status = 'LINKED_SANDBOX' AND tenant_id = ?
      `).get(tenantId) as { c: number };

      res.json({
        currentMonth,
        transactionsCount,
        threshold,
        progressPercent: Math.min(100, Math.round((transactionsCount / threshold) * 100)),
        thresholdReached,
        totalIncentiveEarned,
        clinicShare,
        lumeraShare,
        breakdown,
        kycVerifiedPatients: kycRow?.c || 0,
        recentTransactions,
        schemeDetails: {
          schemeName: "NHA Digital Health Incentive Scheme (DHIS v3)",
          baseRate: `${formatINR(20)} / Qualifying Transaction`,
          splitRatio: `70% Facility (${formatINR(14)}) / 30% Lumera Digital Solution (${formatINR(6)})`,
          disbursementSchedule: "Simulated ledger only (local stub — not a live incentive rail)",
          notice: "DHIS meter is a local stub — not a live incentive claim.",
        },
      });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to fetch DHIS overview: " + err.message });
    }
  });

  // Simulate a DHIS transaction for testing & demonstration. Auth runs before the production gate
  // so an anonymous caller is 401 even when simulators are disabled.
  router.post("/dhis/simulate-transaction", ...dhisSimulateGuards, (req, res) => {
    const tenantId = sessionClinicTenant(req, res);
    if (!tenantId) return;
    try {
      const { type = "OP_CONSULT", abhaAddress = "rajiv.saxena@abdm" } = req.body || {};
      const validTypes: Array<"OP_CONSULT" | "PRESCRIPTION" | "DIAGNOSTIC_REPORT" | "DISCHARGE_SUMMARY"> = [
        "OP_CONSULT",
        "PRESCRIPTION",
        "DIAGNOSTIC_REPORT",
        "DISCHARGE_SUMMARY",
      ];
      const selectedType = validTypes.includes(type) ? type : "OP_CONSULT";

      const tx = recordDhisTransaction({
        tenantId,
        transactionType: selectedType,
        abhaAddress,
        abhaNumber: "91-4428-9102-3841",
        kycStatus: "LINKED_SANDBOX",
        recordId: `rec-${crypto.randomUUID().slice(0, 8)}`,
        fhirBundleId: `bundle-${crypto.randomUUID().slice(0, 8)}`,
      });
      if (!tx) {
        return res.status(500).json({ error: "Failed to simulate transaction: ledger write rejected" });
      }

      res.json({
        success: true,
        transaction: tx,
        message: `Successfully registered 1 ${selectedType} DHIS transaction. Meter updated.`,
      });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to simulate transaction: " + err.message });
    }
  });

  // FHIR Bundle Validation and Inspector Endpoint.
  // Staff-only synthetic sample. Never reads patients or doctors.
  router.get("/fhir/sample/:type", ...fhirSampleGuards, (req, res) => {
    const { type } = req.params;
    const patientContext = FHIR_SAMPLE_PATIENT;
    const doctorContext = FHIR_SAMPLE_DOCTOR;

    const tenantContext: TenantContext = {
      id: "tenant-lumera-main",
      name: ABDM_CONFIG.FACILITY_NAME,
      hfrId: ABDM_CONFIG.HFR_ID,
    };

    if (type === "prescription") {
      const bundle = createPrescriptionBundle(
        {
          id: "rx-sample-01",
          rxNumber: "RX-2026-0819",
          date: new Date().toISOString(),
          diagnosis: "Type 2 Diabetes Mellitus with Microalbuminuria",
          icd10Code: "E11.9",
          medicines: [
            { name: "Metformin 500mg", dosage: "1 Tab", frequency: "Twice daily with meals", duration: "30 Days", route: "Oral" },
            { name: "Empagliflozin 10mg", dosage: "1 Tab", frequency: "Once daily morning", duration: "30 Days", route: "Oral" },
          ],
        },
        patientContext,
        doctorContext,
        tenantContext
      );
      return res.json(bundle);
    }

    if (type === "diagnostic") {
      const bundle = createDiagnosticReportBundle(
        {
          id: "lab-sample-01",
          date: new Date().toISOString(),
          category: "Metabolic & Renal Profile",
          labName: "Lumera Pathology & Diagnostic Lab",
          doctorInterpretation: "Mild renal insufficiency noted. Metformin dosage adjusted.",
          results: [
            { param: "HbA1c", value: 7.8, unit: "%", normalRange: "< 5.7", status: "High" },
            { param: "Fasting Blood Sugar", value: 142, unit: "mg/dL", normalRange: "70 - 99", status: "High" },
            { param: "Serum Creatinine", value: 1.28, unit: "mg/dL", normalRange: "0.6 - 1.1", status: "High" },
            { param: "eGFR", value: 58, unit: "mL/min/1.73m²", normalRange: "> 90", status: "Low" },
          ],
        },
        patientContext,
        doctorContext,
        tenantContext
      );
      return res.json(bundle);
    }

    // Default: OP Consult
    const bundle = createOPConsultBundle(
      {
        id: "opd-sample-01",
        tokenNumber: 4,
        date: new Date().toISOString(),
        consultationType: "New Outpatient Consultation",
        diagnosis: "Lumbar Disc Strain (L4-L5) with Myofascial Pain",
        icd10Code: "M54.5",
        vitals: {
          bpSys: 124,
          bpDia: 82,
          heartRate: 74,
          temperature: 98.4,
          spO2: 99,
          weight: 72,
          height: 172,
        },
      },
      patientContext,
      doctorContext,
      tenantContext
    );
    return res.json(bundle);
  });

  // -------------------------------------------------------------
}
