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
  findTenantArtefactByConsentId,
  findTenantEncounterDoctor,
} from "./abdm-internal.ts";
import { decryptFidelius, encryptFidelius, generateFideliusKeyMaterial } from "./abdm-fidelius.ts";
import { createPrescriptionBundle } from "./fhir.ts";
import { authorizeNhaCallback, nhaCallbackFacilityId, nhaRequestId } from "./abdm-callback-auth.ts";
import {
  hipConsentOnNotify,
  hipHealthInfoNotify,
  hipHealthInfoOnRequest,
  hipOnDiscover,
  hipOnLinkConfirm,
  hipOnLinkInit,
  hipLinkCareContext,
  hipNotifyCareContext,
  hipPushHealthInformation,
  hiuConsentFetch,
  hiuConsentOnNotify,
  hiuHealthInformationRequest,
  newRequestId,
} from "./abdm-sandbox-client.ts";
import { abdmCallbackPublicUrl } from "./abdm-config.ts";
import {
  deleteAbdmRuntimeState,
  getAbdmRuntimeState,
  listAbdmRuntimeStateKeys,
  putAbdmRuntimeState,
  type DiscoveredCareContext,
  type HiuConsentMap,
  type HiuKeyMaterial,
  type PendingHipLink,
  type PendingLinkInit,
} from "./abdm-runtime-store.ts";

function tenantIdFromFacility(req: Request): string | null {
  const headerId = nhaCallbackFacilityId(req);
  if (!headerId) return null;
  const tenant = getDb()
    .prepare("SELECT id FROM tenants WHERE hfr_id = ? AND TRIM(hfr_id) != ''")
    .get(headerId) as { id: string } | undefined;
  return tenant?.id || null;
}

function responseRequestId(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const rec = body as Record<string, unknown>;
  const response = rec.response;
  if (response && typeof response === "object") {
    return String((response as Record<string, unknown>).requestId || "").trim();
  }
  return String(rec.requestId || "").trim();
}

function resolveHiuPatientId(tenantId: string, req: Request): string {
  const bodyPatient = String(req.body?.patientId || req.body?.patient_id || "").trim();
  if (bodyPatient && getTenantPatient(tenantId, bodyPatient)) return bodyPatient;
  const notification = (req.body?.notification || {}) as Record<string, unknown>;
  const consent = (req.body?.consent || {}) as Record<string, unknown>;
  const detail = (consent.consentDetail || consent) as Record<string, unknown>;
  const ids = [
    notification.consentRequestId,
    req.body?.consentRequestId,
    detail.consentId,
    consent.consentId,
    req.body?.consentId,
    ...(Array.isArray(notification.consentArtefacts)
      ? notification.consentArtefacts.map((item) => (item as { id?: string }).id)
      : []),
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  for (const id of ids) {
    const mapped = getAbdmRuntimeState<HiuConsentMap>(`hiu:${id}`);
    if (mapped?.tenantId === tenantId && mapped.patientId) return mapped.patientId;
    const artefact = findTenantArtefactByConsentId(tenantId, id);
    if (artefact?.patientId) return String(artefact.patientId);
  }
  const abha = String(
    (detail.patient as { id?: string } | undefined)?.id ||
      (notification.patient as { id?: string } | undefined)?.id ||
      ""
  ).trim();
  const row = abha ? findTenantPatientByAbha(tenantId, abha, abha) : undefined;
  return row ? mapPatient(row).id : "";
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
  opts?: {
    roleHeader?: "hip" | "hiu" | "either";
    answersOutbound?: boolean;
    allowPeerSession?: boolean;
    directTransfer?: boolean;
  }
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
    const facilityId = nhaCallbackFacilityId(req);
    if (!row) {
      if (resolveAbdmMode() === "sandbox") {
        void hipOnDiscover({
          transactionId,
          error: { code: 1000, message: "No patient found" },
          response: { requestId },
        }, facilityId).catch((err) => console.error("[ABDM] on-discover failed", err));
      }
      return ack(res, 202, { found: false, careContexts: [] });
    }
    const patient = mapPatient(row);
    const careContexts = careContextsForPatient(tenantId, patient.id);
    putAbdmRuntimeState(
      `discover:${transactionId || requestId}`,
      {
        tenantId,
        facilityId,
        patientId: patient.id,
        patientReference: patient.uhid,
        display: patient.name,
        careContexts,
      },
      30 * 60 * 1000
    );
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
      }, facilityId).catch((err) => console.error("[ABDM] on-discover failed", err));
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
    const facilityId = nhaCallbackFacilityId(req);
    const transactionId = String(req.body?.transactionId || "").trim();
    const discovered = transactionId ? getAbdmRuntimeState<DiscoveredCareContext>(`discover:${transactionId}`) : undefined;
    if (
      !discovered ||
      discovered.tenantId !== tenantId ||
      discovered.facilityId !== facilityId ||
      !discovered.patientId
    ) {
      if (resolveAbdmMode() === "sandbox") {
        void hipOnLinkInit({
          error: { code: 1000, message: "Discovery record is missing or does not match this facility" },
          response: { requestId },
        }, facilityId).catch((err) => console.error("[ABDM] on-init failed", err));
      }
      return res.status(400).json({
        error: "Discovery record is missing or does not match this facility",
        abdmMode: resolveAbdmMode(),
        sandboxNotice: NHA_SANDBOX_NOTICE,
      });
    }
    const linkRef = `link-${crypto.randomUUID().slice(0, 8)}`;
    const otp = resolveAbdmMode() === "sandbox" ? "123456" : String(crypto.randomInt(100000, 999999));
    putAbdmRuntimeState(
      `link:${linkRef}`,
      {
        tenantId,
        facilityId,
        transactionId,
        linkRef,
        otp,
        patientId: discovered.patientId,
        patientReference: discovered.patientReference,
        display: discovered.display,
        careContexts: discovered.careContexts,
      } satisfies PendingLinkInit,
      10 * 60 * 1000
    );
    if (resolveAbdmMode() === "sandbox") {
      void hipOnLinkInit({
        transactionId,
        link: {
          referenceNumber: linkRef,
          authenticationType: "MEDIATE",
          meta: { communicationMedium: "MOBILE", communicationHint: "OTP", communicationExpiry: new Date(Date.now() + 600000).toISOString() },
        },
        response: { requestId },
      }, facilityId).catch((err) => console.error("[ABDM] on-init failed", err));
    }
    return ack(res, 202, { linkRefNumber: linkRef });
  };

  const linkConfirm = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hip" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const requestId = nhaRequestId(req);
    const facilityId = nhaCallbackFacilityId(req);
    const confirmation = (req.body?.confirmation || {}) as Record<string, unknown>;
    const linkRef = String(confirmation.linkRefNumber || req.body?.linkRefNumber || "").trim();
    const token = String(confirmation.token || req.body?.token || "").trim();
    const pending = linkRef ? getAbdmRuntimeState<PendingLinkInit>(`link:${linkRef}`) : undefined;
    if (
      !pending ||
      pending.tenantId !== tenantId ||
      pending.facilityId !== facilityId ||
      !pending.patientId ||
      !token ||
      token !== pending.otp
    ) {
      if (resolveAbdmMode() === "sandbox") {
        void hipOnLinkConfirm({
          error: { code: 1000, message: "OTP or link reference is invalid" },
          response: { requestId },
        }, facilityId).catch((err) => console.error("[ABDM] on-confirm failed", err));
      }
      return res.status(400).json({
        error: "OTP or link reference is invalid",
        abdmMode: resolveAbdmMode(),
        sandboxNotice: NHA_SANDBOX_NOTICE,
      });
    }
    if (resolveAbdmMode() === "sandbox") {
      void hipOnLinkConfirm({
        patient: {
          referenceNumber: pending.patientReference || pending.patientId,
          display: pending.display || "linked",
          careContexts: pending.careContexts,
        },
        response: { requestId },
      }, facilityId).catch((err) => console.error("[ABDM] on-confirm failed", err));
    }
    if (pending.patientId && getTenantPatient(tenantId, pending.patientId)) {
      storeConsentArtefact(
        tenantId,
        pending.patientId,
        { consentId: linkRef, kind: "hip_link_confirm", status: "LINKED", purpose: "hip_link_confirm" },
        { name: "ABDM callback" },
        "gateway_signed"
      );
    }
    deleteAbdmRuntimeState(`link:${linkRef}`);
    return ack(res, 202, { linkRefNumber: linkRef });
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
      }, nhaCallbackFacilityId(req)).catch((err) => console.error("[ABDM] hip on-notify ack failed", err));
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
      }, nhaCallbackFacilityId(req)).catch((err) => console.error("[ABDM] hip on-request ack failed", err));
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
      nonce?: string;
    };
    const dataPushUrl = String(hiRequest.dataPushUrl || req.body?.dataPushUrl || "").trim();
    if (resolveAbdmMode() === "sandbox" && dataPushUrl) {
      const facilityId = nhaCallbackFacilityId(req);
      const requesterKey = String(keyMaterial.dhPublicKey?.keyValue || "").trim();
      const requesterNonce = String(keyMaterial.nonce || "").trim();
      if (!requesterKey || !requesterNonce) {
        return res.status(400).json({
          error: "Health information request is missing Curve25519 key material",
          abdmMode: resolveAbdmMode(),
          sandboxNotice: NHA_SANDBOX_NOTICE,
        });
      }
      const hipKeys = generateFideliusKeyMaterial();
      const encryptedContent = encryptFidelius({
        plaintext: JSON.stringify(rxBundle),
        senderPrivateKey: hipKeys.privateKey,
        requesterPublicKey: requesterKey,
        senderNonce: hipKeys.nonce,
        requesterNonce,
      });
      const checksum = crypto.createHash("md5").update(JSON.stringify(rxBundle)).digest("hex");
      void hipPushHealthInformation(dataPushUrl, {
        pageNumber: 1,
        pageCount: 1,
        transactionId,
        entries: [
          {
            content: encryptedContent,
            media: "application/fhir+json",
            checksum,
            careContextReference: ref,
          },
        ],
        keyMaterial: {
          cryptoAlg: "ECDH",
          curve: "Curve25519",
          dhPublicKey: {
            keyValue: hipKeys.publicKey,
            expiry: new Date(Date.now() + 3600000).toISOString(),
            parameters: "Ephemeral public key",
          },
          nonce: hipKeys.nonce,
        },
      }, facilityId)
        .then(() =>
          hipHealthInfoNotify({
            notification: {
              consentId: grantId,
              transactionId,
              doneAt: new Date().toISOString(),
              notifier: { type: "HIP", id: facilityId },
              statusNotification: { sessionStatus: "TRANSFERRED", hipId: facilityId },
            },
          }, facilityId)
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
    const patientId = resolveHiuPatientId(tenantId, req);
    const facilityId = nhaCallbackFacilityId(req);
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
      putAbdmRuntimeState(
        `hiu:${consentRequestId}`,
        { tenantId, patientId, facilityId, localConsentRequestId: consentRequestId, abhaAddress: "" } satisfies HiuConsentMap,
        24 * 60 * 60 * 1000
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
      }, facilityId).catch((err) => console.error("[ABDM] hiu on-notify ack failed", err));
      for (const item of artefacts) {
        const id = String((item as { id?: string }).id || "").trim();
        if (!id) continue;
        if (patientId) {
          putAbdmRuntimeState(
            `hiu:${id}`,
            { tenantId, patientId, facilityId, localConsentRequestId: consentRequestId, abhaAddress: "" } satisfies HiuConsentMap,
            24 * 60 * 60 * 1000
          );
        }
        void hiuConsentFetch({ consentId: id }, facilityId).catch((err) => console.error("[ABDM] consent fetch failed", err));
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
    const patientId = resolveHiuPatientId(tenantId, req);
    const facilityId = nhaCallbackFacilityId(req);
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
      putAbdmRuntimeState(
        `hiu:${consentId}`,
        { tenantId, patientId, facilityId, localConsentRequestId: consentId, abhaAddress: "" } satisfies HiuConsentMap,
        24 * 60 * 60 * 1000
      );
      if (resolveAbdmMode() === "sandbox" && consentId) {
        const existing = getAbdmRuntimeState<HiuKeyMaterial>(`hiu-key:${consentId}`);
        const keys = existing || generateFideliusKeyMaterial();
        if (!existing) {
          putAbdmRuntimeState(
            `hiu-key:${consentId}`,
            { privateKey: keys.privateKey, publicKey: keys.publicKey, nonce: keys.nonce, consentId } satisfies HiuKeyMaterial,
            60 * 60 * 1000
          );
        }
        if (!getAbdmRuntimeState(`hiu-hi:${consentId}`)) {
          const requestId = newRequestId();
          putAbdmRuntimeState(`hiu-hi:${consentId}`, { consentId, requestId, requestedAt: Date.now() }, 60 * 60 * 1000);
          putAbdmRuntimeState(
            `hiu-hi-req:${requestId}`,
            { tenantId, consentId, facilityId, patientId },
            60 * 60 * 1000
          );
          const dataPushUrl = `${abdmCallbackPublicUrl()}/api/v3/hiu/health-information/transfer`;
          void hiuHealthInformationRequest({
            hiRequest: {
              consent: { id: consentId },
              dateRange: (detail.permission as { dateRange?: unknown } | undefined)?.dateRange,
              dataPushUrl,
              keyMaterial: {
                cryptoAlg: "ECDH",
                curve: "Curve25519",
                dhPublicKey: {
                  expiry: new Date(Date.now() + 3600000).toISOString(),
                  parameters: "Ephemeral public key",
                  keyValue: keys.publicKey,
                },
                nonce: keys.nonce,
              },
            },
          }, facilityId, requestId).catch((err) => {
            deleteAbdmRuntimeState(`hiu-hi:${consentId}`);
            deleteAbdmRuntimeState(`hiu-hi-req:${requestId}`);
            console.error("[ABDM] HIU health-information request failed", err);
          });
        }
      }
    }
    return ack(res, 200, { consentId });
  };

  const decryptHiuTransfer = (body: Record<string, unknown>, consentId: string): number => {
    const keys = consentId ? getAbdmRuntimeState<HiuKeyMaterial>(`hiu-key:${consentId}`) : undefined;
    const entries = Array.isArray(body.entries) ? body.entries : [];
    const keyMaterial = (body.keyMaterial || {}) as { dhPublicKey?: { keyValue?: string }; nonce?: string };
    const senderKey = String(keyMaterial.dhPublicKey?.keyValue || "").trim();
    const senderNonce = String(keyMaterial.nonce || "").trim();
    let decrypted = 0;
    if (keys && senderKey && senderNonce) {
      for (const entry of entries) {
        const content = String((entry as { content?: string }).content || "");
        if (!content) continue;
        try {
          decryptFidelius({
            encryptedData: content,
            requesterPrivateKey: keys.privateKey,
            senderPublicKey: senderKey,
            senderNonce,
            requesterNonce: keys.nonce,
          });
          decrypted += 1;
        } catch (err) {
          console.error("[ABDM] HIU transfer decrypt failed", err);
        }
      }
    }
    return decrypted;
  };

  const resolveHiuTransferTenant = (body: Record<string, unknown>) => {
    const transactionId = String(body.transactionId || "").trim();
    const hiRequest = (body.hiRequest || {}) as { consent?: { id?: string } };
    const mapped = transactionId
      ? getAbdmRuntimeState<{ tenantId: string; consentId: string; facilityId: string }>(`hiu-tx:${transactionId}`)
      : undefined;
    const consentId = String(mapped?.consentId || body.consentId || hiRequest.consent?.id || "").trim();
    const consentMap = consentId ? getAbdmRuntimeState<HiuConsentMap>(`hiu:${consentId}`) : undefined;
    return {
      transactionId,
      consentId,
      tenantId: mapped?.tenantId || consentMap?.tenantId || "",
    };
  };

  const drainPendingHiuTransfer = (transactionId: string, consentId: string): number => {
    const prefix = `hiu-pending:${transactionId}:`;
    const keys = listAbdmRuntimeStateKeys(prefix).sort((left, right) => {
      const leftPage = Number(left.slice(prefix.length));
      const rightPage = Number(right.slice(prefix.length));
      if (Number.isFinite(leftPage) && Number.isFinite(rightPage) && leftPage !== rightPage) return leftPage - rightPage;
      return left.localeCompare(right);
    });
    if (!consentId || !getAbdmRuntimeState<HiuKeyMaterial>(`hiu-key:${consentId}`)) return 0;
    let decrypted = 0;
    for (const key of keys) {
      const page = getAbdmRuntimeState<Record<string, unknown>>(key);
      if (!page) {
        deleteAbdmRuntimeState(key);
        continue;
      }
      const entries = Array.isArray(page.entries) ? page.entries : [];
      const expected = entries.filter((entry) => String((entry as { content?: string }).content || "")).length;
      const pageDecrypted = decryptHiuTransfer(page, consentId);
      if (expected > 0 && pageDecrypted !== expected) continue;
      decrypted += pageDecrypted;
      deleteAbdmRuntimeState(key);
    }
    return decrypted;
  };

  const hiuOnRequest = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hiu", answersOutbound: resolveAbdmMode() === "sandbox" }))) return;
    const hiRequest = (req.body?.hiRequest || req.body || {}) as { transactionId?: string; consent?: { id?: string } };
    const transactionId = String(hiRequest.transactionId || req.body?.transactionId || "").trim();
    const outboundId = responseRequestId(req.body);
    const outstanding = outboundId
      ? getAbdmRuntimeState<{ tenantId: string; consentId: string; facilityId: string }>(`hiu-hi-req:${outboundId}`)
      : undefined;
    const consentId = String(hiRequest.consent?.id || req.body?.consentId || outstanding?.consentId || "").trim();
    const consentMap = consentId ? getAbdmRuntimeState<HiuConsentMap>(`hiu:${consentId}`) : undefined;
    const tenantId = tenantIdFromFacility(req) || outstanding?.tenantId || consentMap?.tenantId || "";
    if (tenantId && transactionId) {
      putAbdmRuntimeState(
        `hiu-tx:${transactionId}`,
        { tenantId, consentId, facilityId: nhaCallbackFacilityId(req) || outstanding?.facilityId || consentMap?.facilityId || "" },
        60 * 60 * 1000
      );
      if (consentId) drainPendingHiuTransfer(transactionId, consentId);
    }
    return ack(res, 200, { transactionId });
  };

  const hiuTransfer = async (req: Request, res: Response) => {
    if (
      !(await requireCallback(req, res, {
        roleHeader: "hiu",
        allowPeerSession: resolveAbdmMode() === "sandbox",
        directTransfer: resolveAbdmMode() === "sandbox",
      }))
    ) {
      return;
    }
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const resolved = resolveHiuTransferTenant(body);
    if (!resolved.transactionId) return ack(res, 400, { error: "transactionId is required" });
    if (resolved.tenantId) {
      let decrypted = decryptHiuTransfer(body, resolved.consentId);
      const entries = Array.isArray(body.entries) ? body.entries : [];
      const expected = entries.filter((entry) => String((entry as { content?: string }).content || "")).length;
      if (
        body.pageNumber !== undefined &&
        body.pageNumber !== null &&
        String(body.pageNumber).trim() !== "" &&
        (expected === 0 || decrypted === expected)
      ) {
        deleteAbdmRuntimeState(`hiu-pending:${resolved.transactionId}:${String(body.pageNumber)}`);
      }
      if (resolved.consentId) decrypted += drainPendingHiuTransfer(resolved.transactionId, resolved.consentId);
      return ack(res, 202, { transactionId: resolved.transactionId, decryptedEntries: decrypted });
    }
    const outstanding = listAbdmRuntimeStateKeys("hiu-hi:");
    if (resolveAbdmMode() === "sandbox" && !outstanding.length) {
      return ack(res, 401, { error: "Unknown health-information transaction" });
    }
    const encoded = JSON.stringify(body);
    if (encoded.length > 2_000_000) return ack(res, 413, { error: "Health-information page is too large to buffer" });
    const pendingKeys = listAbdmRuntimeStateKeys("hiu-pending:");
    const transactionPrefix = `hiu-pending:${resolved.transactionId}:`;
    const transactionPages = pendingKeys.filter((key) => key.startsWith(transactionPrefix));
    const pendingTransactions = new Set(
      pendingKeys
        .map((key) => key.slice("hiu-pending:".length).replace(/:[^:]+$/, ""))
        .filter((transactionId) => !getAbdmRuntimeState(`hiu-tx:${transactionId}`))
    );
    const pendingCap = Math.max(1, outstanding.length || 1);
    if (!transactionPages.length && pendingTransactions.size >= pendingCap) {
      return ack(res, 503, { error: "Too many pending health-information transfers" });
    }
    const pageNumber =
      body.pageNumber !== undefined && body.pageNumber !== null && String(body.pageNumber).trim() !== ""
        ? String(body.pageNumber)
        : String(transactionPages.length);
    const pageKey = `${transactionPrefix}${pageNumber}`;
    if (!pendingKeys.includes(pageKey) && transactionPages.length >= 32) {
      return ack(res, 429, { error: "Too many pending health-information pages" });
    }
    putAbdmRuntimeState(pageKey, body, 20 * 60 * 1000);
    const mapped = resolveHiuTransferTenant(body);
    if (mapped.tenantId && mapped.consentId) {
      const decrypted = drainPendingHiuTransfer(resolved.transactionId, mapped.consentId);
      return ack(res, 202, { transactionId: resolved.transactionId, decryptedEntries: decrypted });
    }
    return ack(res, 202, { transactionId: resolved.transactionId, pending: true, decryptedEntries: 0 });
  };

  const hiuOnInit = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hiu", answersOutbound: resolveAbdmMode() === "sandbox" }))) return;
    const tenantId = tenantIdFromFacility(req);
    if (!tenantId) return ack(res, 401, { error: "Unknown facility" });
    const outboundId = responseRequestId(req.body);
    const pending = outboundId ? getAbdmRuntimeState<HiuConsentMap>(`hiu-out:${outboundId}`) : undefined;
    const nhaId = String(req.body?.consentRequest?.id || req.body?.consentRequestId || "").trim();
    if (pending && pending.tenantId === tenantId && nhaId) {
      putAbdmRuntimeState(`hiu:${nhaId}`, { ...pending, localConsentRequestId: pending.localConsentRequestId }, 24 * 60 * 60 * 1000);
      putAbdmRuntimeState(`hiu:${pending.localConsentRequestId}`, pending, 24 * 60 * 60 * 1000);
      if (getTenantPatient(tenantId, pending.patientId)) {
        storeConsentArtefact(
          tenantId,
          pending.patientId,
          { consentId: nhaId, kind: "hiu_consent_init", status: "REQUESTED", purpose: "hiu_consent_init" },
          { name: "ABDM callback" },
          "gateway_signed"
        );
      }
    }
    return ack(res, 202, { consentRequestId: nhaId });
  };

  const hipOnGenerateToken = async (req: Request, res: Response) => {
    if (!(await requireCallback(req, res, { roleHeader: "hip", answersOutbound: resolveAbdmMode() === "sandbox" }))) return;
    const outboundId = responseRequestId(req.body);
    const pending = outboundId ? getAbdmRuntimeState<PendingHipLink>(`hip-link:${outboundId}`) : undefined;
    const linkToken = String(req.body?.linkToken || req.body?.token || "").trim();
    if (pending && linkToken && resolveAbdmMode() === "sandbox") {
      try {
        await hipLinkCareContext(
          {
            abhaAddress: pending.abhaAddress,
            abhaNumber: pending.abhaNumber,
            patient: {
              referenceNumber: pending.patientId,
              display: pending.display,
              careContexts: [{ referenceNumber: pending.careContextReference, display: pending.display }],
              hiType: "Prescription",
              count: 1,
            },
          },
          linkToken,
          pending.facilityId
        );
        await hipNotifyCareContext(
          {
            notification: {
              patient: { id: pending.abhaAddress },
              careContext: { patientReference: pending.patientId, careContextReference: pending.careContextReference },
              hiTypes: ["Prescription"],
              date: new Date().toISOString(),
              hip: { id: pending.facilityId },
            },
          },
          linkToken,
          pending.facilityId
        );
      } catch (err) {
        console.error("[ABDM] HIP link after token failed", err);
      }
    }
    return ack(res, 202);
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
    ["/api/v3/hiu/consent/request/on-init", hiuOnInit],
    ["/api/v3/hiu/consent/request/on-status", passthroughAck("hiu")],
    ["/api/v3/hip/token/on-generate-token", hipOnGenerateToken],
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
