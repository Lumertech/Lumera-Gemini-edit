/**
 * Durable ABDM sandbox correlation state.
 * Request ids, pending HIP links, HIU consent maps, and ECDH keys must survive
 * process restarts and multi-instance callback delivery.
 */

import { getDb } from "./db.ts";

const TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS abdm_runtime_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )
`;

function ensureTable(): void {
  getDb().exec(TABLE_SQL);
}

export function putAbdmRuntimeState(key: string, value: unknown, ttlMs: number): void {
  const id = String(key || "").trim();
  if (!id) return;
  ensureTable();
  const expiresAt = Date.now() + Math.max(1_000, ttlMs);
  getDb()
    .prepare(
      `INSERT INTO abdm_runtime_state (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`
    )
    .run(id, JSON.stringify(value), expiresAt);
}

export function getAbdmRuntimeState<T>(key: string): T | undefined {
  const id = String(key || "").trim();
  if (!id) return undefined;
  ensureTable();
  const row = getDb()
    .prepare("SELECT value, expires_at FROM abdm_runtime_state WHERE key = ?")
    .get(id) as { value: string; expires_at: number } | undefined;
  if (!row) return undefined;
  if (Number(row.expires_at) <= Date.now()) {
    getDb().prepare("DELETE FROM abdm_runtime_state WHERE key = ?").run(id);
    return undefined;
  }
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return undefined;
  }
}

export function deleteAbdmRuntimeState(key: string): void {
  const id = String(key || "").trim();
  if (!id) return;
  ensureTable();
  getDb().prepare("DELETE FROM abdm_runtime_state WHERE key = ?").run(id);
}

export function rememberDurableAbdmRequestId(requestId: string): void {
  putAbdmRuntimeState(`req:${requestId}`, { at: Date.now() }, 30 * 60 * 1000);
}

export function hasDurableAbdmRequestId(requestId: string): boolean {
  return Boolean(getAbdmRuntimeState(`req:${requestId}`));
}

export type PendingHipLink = {
  tenantId: string;
  patientId: string;
  facilityId: string;
  abhaAddress: string;
  careContextReference: string;
  display: string;
  requestId: string;
};

export type PendingLinkInit = {
  tenantId: string;
  facilityId: string;
  transactionId: string;
  linkRef: string;
  otp: string;
  patientId: string;
  patientReference: string;
  display: string;
  careContexts: Array<{ referenceNumber: string; display: string }>;
};

export type HiuConsentMap = {
  tenantId: string;
  patientId: string;
  facilityId: string;
  localConsentRequestId: string;
  abhaAddress: string;
};

export type HiuKeyMaterial = {
  privateKeyHex: string;
  publicKeyHex: string;
  nonce: string;
  consentId: string;
};
