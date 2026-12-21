/**
 * NHA v3 callback routes mounted at `/api/abdm/callback`.
 * Paths follow `{bridge}/api/v3/...` as registered with the gateway.
 * Existing `/api/abdm/hip|hiu` freeze paths stay on the ABDM router for stub/tests.
 */

import { Router, type Request, type Response } from "express";
import crypto from "node:crypto";
import { getDb, mapPatient, writeAudit } from "./db.ts";
import { findTenantPatientByAbha, getTenantPatient, listTenantConsentArtefacts, storeConsentArtefact } from "./clinical.ts";
import { isAbdmPlaceholderRegistryMode, resolveAbdmMode } from "./abdm-mode.ts";
import { formatAbdmArtefactLabel } from "../src/lib/abdmRegistryLabel.ts";
import {
  ABDM_CONFIG,
  NHA_SANDBOX_NOTICE,
  careContextReference,
  consentAllowsFetch,
  encryptFhirPayloadWithDiffieHellman,
  findTenantArtefactByConsentId,
  findTenantEncounterDoctor,
} from "./abdm-internal.ts";
import { createPrescriptionBundle } from "./fhir.ts";
import { authorizeNhaCallback, nhaCallbackFacilityId, nhaRequestId } from "./abdm-callback-auth.ts";
import {
  hipConsentOnNotify,
  hipHealthInfoNotify,
  hipHealthInfoOnRequest,
  hipOnDiscover,
  hipOnLinkConfirm,
  hipOnLinkInit,
  hipPushHealthInformation,
  hiuConsentFetch,
  hiuConsentOnNotify,
  hiuHealthInformationRequest,
} from "./abdm-sandbox-client.ts";
import { abdmCallbackPublicUrl } from "./abdm-config.ts";

function tenantIdFromFacility(req: Request): string | null {
  const headerId = nhaCallbackFacilityId(req);
  if (!headerId) return null;
  const tenant = getDb()
    .prepare("SELECT id FROM tenants WHERE hfr_id = ? AND TRIM(hfr_id) != ''")
    .get(headerId) as { id: string } | undefined;
  return tenant?.id || null;
}

function identifiersFromDiscover(body: Record<string, unknown>): { abhaNumber: string; abhaAddress: string } {
  const patient = body.patient && typeof body.patient === "object" ? (body.patient as Record<string, unknown>) : {};
  const lists = [patient.verifiedIdentifiers, patient.unverifiedIdentifiers, body.verifiedIdentifiers];
  let abhaNumber = String(body.abhaNumber || body.abha_number || patient.id || "").trim();
  let abhaAddress = String(body.abhaAddress || body.abha_address || "").trim();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const type = String((item as { type?: string }).type || "").toUpperCase();
      const value = String((item as { value?: string }).value || "").trim();
      if (!value) continue;
      if (type === "ABHA_NUMBER" && !abhaNumber) abhaNumber = value;
      if ((type === "ABHA_ADDRESS" || type === "ABHA") && !abhaAddress) abhaAddress = value;
      if (value.includes("@") && !abhaAddress) abhaAddress = value;
    }
  }
  if (abhaNumber.includes("@") && !abhaAddress) {
    abhaAddress = abhaNumber;
    abhaNumber = "";
  }
  return { abhaNumber, abhaAddress };
}

function ack(res: Response, status: number, extra: Record<string, unknown> = {}) {
  return res.status(status).json({
    status: status === 200 ? "OK" : "ACKNOWLEDGED",
    abdmMode: resolveAbdmMode(),
    sandboxNotice: NHA_SANDBOX_NOTICE,
    ...extra,
  });
}

async function requireCallback(
  req: Request,
  res: Response,
  opts?: { roleHeader?: "hip" | "hiu" | "either"; answersOutbound?: boolean }
): Promise<boolean> {
  const decision = await authorizeNhaCallback(req, opts);
  if (decision.ok === true) return true;
  res.status(decision.status).json({
    error: decision.error,
    abdmMode: resolveAbdmMode(),
    sandboxNotice: NHA_SANDBOX_NOTICE,
  });
  return false;
}

function careContextsForPatient(tenantId: string, patientId: string) {
  return listTenantConsentArtefacts(tenantId, patientId)
    .filter(
      (item) =>
        String((item as { kind?: string }).kind || "") === "hip_care_context" ||
        (item as { careContextReference?: string }).careContextReference
    )
    .map((item) => ({
      referenceNumber: String((item as { careContextReference?: string }).careContextReference || item.consentId),
      display: String((item as { display?: string }).display || item.consentId),
    }));
}

export function createAbdmCallbackRouter(): Router {
  const router = Router();

  const discover = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hip" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const { abhaNumber, abhaAddress } = identifiersFromDiscover(body);
    const row = findTenantPatientByAbha(tenantId, abhaNumber, abhaAddress);
    const transactionId = String(body.transactionId || "").trim();
    const requestId = nhaRequestId(req);
    if (!row) {
      if (resolveAbdmMode() === "sandbox") {
        void hipOnDiscover({
          transactionId,
          error: { code: 1000, message: "No patient found" },
          response: { requestId },
        }).catch((err) => console.error("[ABDM] on-discover failed", err));
      }
      return ack(res, 202, { found: false, careContexts: [] });
    }
    const patient = mapPatient(row);
    const careContexts = careContextsForPatient(tenantId, patient.id);
    if (resolveAbdmMode() === "sandbox") {
      void hipOnDiscover({
        transactionId,
        patient: {
          referenceNumber: patient.uhid,
          display: patient.name,
          careContexts,
          matchedBy: abhaAddress ? ["ABHA_ADDRESS"] : ["ABHA_NUMBER"],
        },
        response: { requestId },
      }).catch((err) => console.error("[ABDM] on-discover failed", err));
    }
    return ack(res, 202, {
      found: true,
      patientId: patient.id,
      careContexts,
    });
  };

  const linkInit = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hip" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const requestId = nhaRequestId(req);
    const transactionId = String(req.body?.transactionId || "").trim();
    const linkRef = `link-${crypto.randomUUID().slice(0, 8)}`;
    if (resolveAbdmMode() === "sandbox") {
      void hipOnLinkInit({
        transactionId,
        link: {
          referenceNumber: linkRef,
          authenticationType: "MEDIATE",
          meta: { communicationMedium: "MOBILE", communicationHint: "OTP", communicationExpiry: new Date(Date.now() + 600000).toISOString() },
        },
        response: { requestId },
      }).catch((err) => console.error("[ABDM] on-init failed", err));
    }
    return ack(res, 202, { linkRefNumber: linkRef });
  };

  const linkConfirm = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hip" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const requestId = nhaRequestId(req);
    const patientRef = String(req.body?.confirmation?.token || req.body?.patientId || "").trim();
    if (resolveAbdmMode() === "sandbox") {
      void hipOnLinkConfirm({
        patient: {
          referenceNumber: patientRef || tenantId,
          display: "linked",
          careContexts: [],
        },
        response: { requestId },
      }).catch((err) => console.error("[ABDM] on-confirm failed", err));
    }
    const patientId = String(req.body?.patientId || req.body?.patient_id || "").trim();
    if (patientId && getTenantPatient(tenantId, patientId)) {
      const persistId = String(req.body?.consentId || `hip-link-${crypto.randomUUID().slice(0, 8)}`);
      storeConsentArtefact(
        tenantId,
        patientId,
        { consentId: persistId, kind: "hip_link_confirm", status: "LINKED", purpose: "hip_link_confirm" },
        { name: "ABDM callback" },
        "gateway_signed"
      );
    }
    return ack(res, 202);
  };

  const hipConsentNotify = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hip" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const notification = (req.body?.notification || req.body || {}) as Record<string, unknown>;
    const consentDetail = (notification.consentDetail || notification.consent || req.body?.consentArtefact || {}) as Record<
      string,
      unknown
    >;
    const consentId = String(
      notification.consentId || consentDetail.consentId || req.body?.consentId || `hip-notify-${crypto.randomUUID().slice(0, 8)}`
    ).trim();
    const patientAbha = String(
      (consentDetail.patient as { id?: string } | undefined)?.id || req.body?.abhaAddress || req.body?.patientId || ""
    ).trim();
    const row =
      findTenantPatientByAbha(tenantId, patientAbha, patientAbha) ||
      (req.body?.patientId ? getTenantPatient(tenantId, String(req.body.patientId)) : undefined);
    if (row) {
      const patient = mapPatient(row);
      storeConsentArtefact(
        tenantId,
        patient.id,
        {
          consentId,
          kind: "hip_notify",
          status: String(notification.status || req.body?.status || "GRANTED"),
          hiTypes: consentDetail.hiTypes || req.body?.hiTypes,
          dateRange: consentDetail.permission
            ? (consentDetail.permission as { dateRange?: unknown }).dateRange
            : req.body?.dateRange,
          purpose: "hip_notify",
        },
        { name: "ABDM callback" },
        "gateway_signed"
      );
      writeAudit(getDb(), null, "ABDM callback", "ABDM hip_notify", `patient ${patient.id} artefact ${consentId}`);
    }
    if (resolveAbdmMode() === "sandbox") {
      void hipConsentOnNotify({
        acknowledgement: { status: "OK", consentId },
        response: { requestId: nhaRequestId(req) },
      }).catch((err) => console.error("[ABDM] hip on-notify ack failed", err));
    }
    return ack(res, 202, {
      consentId,
      consentIdLabel: formatAbdmArtefactLabel(consentId, isAbdmPlaceholderRegistryMode()),
    });
  };

  const hipHealthInfoRequest = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hip" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const hiRequest = (req.body?.hiRequest || req.body || {}) as Record<string, unknown>;
    const consent = (hiRequest.consent || req.body?.consent || {}) as Record<string, unknown>;
    const grantId = String(consent.id || consent.consentId || req.body?.consentId || "").trim();
    const grant = findTenantArtefactByConsentId(tenantId, grantId);
    const patientId = String(req.body?.patientId || grant?.patientId || "").trim();
    const transactionId = String(hiRequest.transactionId || req.body?.transactionId || "").trim();
    if (!grantId || !grant || !patientId || !consentAllowsFetch(grant, { tenantId, patientId })) {
      return res.status(403).json({
        error: "HIU fetch blocked: consent is not granted",
        abdmMode: resolveAbdmMode(),
        sandboxNotice: NHA_SANDBOX_NOTICE,
      });
    }
    const row = getTenantPatient(tenantId, patientId);
    if (!row) {
      return res.status(403).json({ error: "Patient not found", abdmMode: resolveAbdmMode(), sandboxNotice: NHA_SANDBOX_NOTICE });
    }
    if (resolveAbdmMode() === "sandbox") {
      void hipHealthInfoOnRequest({
        hiRequest: { transactionId, sessionStatus: "ACKNOWLEDGED" },
        response: { requestId: nhaRequestId(req) },
      }).catch((err) => console.error("[ABDM] hip on-request ack failed", err));
    }
    const patient = mapPatient(row);
    const encounterId = String(req.body?.encounterId || "").trim();
    const ref = careContextReference(patient.uhid, encounterId);
    const doctor = findTenantEncounterDoctor(tenantId, patientId, encounterId) || {
      id: "",
      name: "",
      reg_number: "",
      specialty: "",
      hpr_id: "",
      qualification: "",
    };
    const persistId = `hip-req-${grantId}`;
    const rxBundle = createPrescriptionBundle(
      {
        id: persistId,
        rxNumber: `RX-SBX-${persistId.slice(-6)}`,
        date: new Date().toISOString(),
        diagnosis: "sandbox record",
        icd10Code: "",
        medicines: [],
      },
      {
        id: patient.id,
        uhid: patient.uhid,
        name: patient.name,
        gender: patient.gender,
        age: patient.age,
        phone: patient.phone,
        abhaNumber: patient.abhaNumber,
        abhaAddress: patient.abhaAddress,
        kycStatus: "LINKED_SANDBOX",
      },
      {
        id: doctor.id,
        name: doctor.name,
        regNumber: doctor.reg_number,
        specialty: doctor.specialty,
        hprId: doctor.hpr_id,
        qualification: doctor.qualification,
      },
      { id: tenantId, name: ABDM_CONFIG.FACILITY_NAME, hfrId: ABDM_CONFIG.HFR_ID }
    );
    const keyMaterial = (hiRequest.keyMaterial || req.body?.keyMaterial || {}) as {
      dhPublicKey?: { keyValue?: string };
    };
    const encrypted = encryptFhirPayloadWithDiffieHellman(rxBundle, keyMaterial.dhPublicKey?.keyValue);
    const dataPushUrl = String(hiRequest.dataPushUrl || req.body?.dataPushUrl || "").trim();
    if (resolveAbdmMode() === "sandbox" && dataPushUrl) {
      void hipPushHealthInformation(dataPushUrl, {
        pageNumber: 1,
        pageCount: 1,
        transactionId,
        entries: [
          {
            content: encrypted.encryptedContent,
            media: "application/fhir+json",
            checksum: encrypted.checksum,
            careContextReference: ref,
          },
        ],
        keyMaterial: {
          cryptoAlg: "ECDH",
          curve: "Curve25519",
          dhPublicKey: { keyValue: encrypted.localPublicKeyHex, expiry: new Date(Date.now() + 3600000).toISOString() },
          nonce: encrypted.nonce,
        },
      })
        .then(() =>
          hipHealthInfoNotify({
            notification: {
              consentId: grantId,
              transactionId,
              doneAt: new Date().toISOString(),
              notifier: { type: "HIP", id: nhaCallbackFacilityId(req) },
              statusNotification: { sessionStatus: "TRANSFERRED", hipId: nhaCallbackFacilityId(req) },
            },
          })
        )
        .catch((err) => console.error("[ABDM] health information push failed", err));
    }
    return ack(res, 202, { transactionId, consentId: grantId });
  };

  const hiuConsentNotify = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hiu" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const notification = (req.body?.notification || req.body || {}) as Record<string, unknown>;
    const consentRequestId = String(notification.consentRequestId || req.body?.consentRequestId || "").trim();
    const status = String(notification.status || req.body?.status || "").toUpperCase();
    const artefacts = Array.isArray(notification.consentArtefacts) ? notification.consentArtefacts : [];
    const patientId = String(req.body?.patientId || "").trim();
    if (patientId && getTenantPatient(tenantId, patientId) && consentRequestId) {
      storeConsentArtefact(
        tenantId,
        patientId,
        {
          consentId: consentRequestId,
          kind: "hiu_consent",
          status: status || "GRANTED",
          purpose: "hiu_consent",
        },
        { name: "ABDM callback" },
        "gateway_signed"
      );
    }
    if (resolveAbdmMode() === "sandbox") {
      const acknowledgement = (artefacts.length ? artefacts : [{ id: consentRequestId }]).map((item) => ({
        status: "OK",
        consentId: String((item as { id?: string }).id || consentRequestId),
      }));
      void hiuConsentOnNotify({
        acknowledgement,
        response: { requestId: nhaRequestId(req) },
      }).catch((err) => console.error("[ABDM] hiu on-notify ack failed", err));
      for (const item of artefacts) {
        const id = String((item as { id?: string }).id || "").trim();
        if (id) void hiuConsentFetch({ consentId: id }).catch((err) => console.error("[ABDM] consent fetch failed", err));
      }
    }
    return ack(res, 200, { consentRequestId, consentStatus: status });
  };

  const hiuOnFetch = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hiu", answersOutbound: resolveAbdmMode() === "sandbox" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const consent = (req.body?.consent || req.body || {}) as Record<string, unknown>;
    const detail = (consent.consentDetail || consent) as Record<string, unknown>;
    const consentId = String(detail.consentId || consent.consentId || req.body?.consentId || "").trim();
    const patientId = String(req.body?.patientId || "").trim();
    if (patientId && consentId && getTenantPatient(tenantId, patientId)) {
      storeConsentArtefact(
        tenantId,
        patientId,
        {
          consentId,
          kind: "hiu_consent",
          status: String(consent.status || "GRANTED"),
          hiTypes: detail.hiTypes,
          dateRange: (detail.permission as { dateRange?: unknown } | undefined)?.dateRange,
          purpose: "hiu_consent",
        },
        { name: "ABDM callback" },
        "gateway_signed"
      );
      if (resolveAbdmMode() === "sandbox" && consentId) {
        const dataPushUrl = `${abdmCallbackPublicUrl()}/api/v3/hiu/health-information/transfer`;
        void hiuHealthInformationRequest({
          hiRequest: {
            consent: { id: consentId },
            dateRange: (detail.permission as { dateRange?: unknown } | undefined)?.dateRange,
            dataPushUrl,
            keyMaterial: {
              cryptoAlg: "ECDH",
              curve: "Curve25519",
              dhPublicKey: { expiry: new Date(Date.now() + 3600000).toISOString(), parameters: "Curve25519/32byte random key", keyValue: "" },
              nonce: crypto.randomBytes(32).toString("base64"),
            },
          },
        }).catch((err) => console.error("[ABDM] HIU health-information request failed", err));
      }
    }
    return ack(res, 200, { consentId });
  };

  const hiuOnRequest = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hiu", answersOutbound: resolveAbdmMode() === "sandbox" }))) return;
    return ack(res, 200, {
      transactionId: String((req.body?.hiRequest as { transactionId?: string } | undefined)?.transactionId || req.body?.transactionId || ""),
    });
  };

  const hiuTransfer = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hiu" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    return ack(res, 202, { transactionId: String(req.body?.transactionId || "") });
  };

  const passthroughAck = (roleHeader: "hip" | "hiu" | "either") => async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader }))) return;
    return ack(res, 202);
  };

  const mounts = [
    ["/api/v3/hip/patient/care-context/discover", discover],
    ["/v3/hip/patient/care-context/discover", discover],
    ["/api/v3/hip/link/care-context/init", linkInit],
    ["/v3/hip/link/care-context/init", linkInit],
    ["/api/v3/hip/link/care-context/confirm", linkConfirm],
    ["/v3/hip/link/care-context/confirm", linkConfirm],
    ["/api/v3/consent/request/hip/notify", hipConsentNotify],
    ["/v3/consent/request/hip/notify", hipConsentNotify],
    ["/api/v3/hip/health-information/request", hipHealthInfoRequest],
    ["/v3/hip/health-information/request", hipHealthInfoRequest],
    ["/api/v3/hiu/consent/request/notify", hiuConsentNotify],
    ["/v3/hiu/consent/request/notify", hiuConsentNotify],
    ["/api/v3/hiu/consent/request/on-notify", hiuConsentNotify],
    ["/v3/hiu/consent/request/on-notify", hiuConsentNotify],
    ["/api/v3/hiu/consent/on-fetch", hiuOnFetch],
    ["/v3/hiu/consent/on-fetch", hiuOnFetch],
    ["/api/v3/hiu/health-information/on-request", hiuOnRequest],
    ["/v3/hiu/health-information/on-request", hiuOnRequest],
    ["/api/v3/hiu/consent/request/on-init", passthroughAck("hiu")],
    ["/api/v3/hiu/consent/request/on-status", passthroughAck("hiu")],
    ["/api/v3/hip/token/on-generate-token", passthroughAck("hip")],
    ["/api/v3/link/on_carecontext", passthroughAck("hip")],
    ["/api/v3/links/context/on-notify", passthroughAck("hip")],
    ["/api/v3/patients/sms/on-notify", passthroughAck("hip")],
    ["/api/v3/hip/patient/share", passthroughAck("hip")],
    ["/health-information/transfer", hiuTransfer],
    ["/api/v3/hiu/health-information/transfer", hiuTransfer],
  ] as const;

  for (const [path, handler] of mounts) {
    router.post(path, (req, res, next) => {
      Promise.resolve(handler(req, res)).catch(next);
    });
  }

  return router;
}
