/**
 * Durable ABDM sandbox correlation state.
 * Request ids, pending HIP links, HIU consent maps, and ECDH keys must survive
 * process restarts and multi-instance callback delivery.
 */

import { getDb } from "./db.ts";

function runtimeExpiryMs(value: string | number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const raw = String(value || "").trim();
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber > 1e12) return asNumber;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

const TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS abdm_runtime_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )
`;

function ensureTable(): void {
  getDb().exec(TABLE_SQL);
}

export function putAbdmRuntimeState(key: string, value: unknown, ttlMs: number): void {
  const id = String(key || "").trim();
  if (!id) return;
  ensureTable();
  const expiresAt = new Date(Date.now() + Math.max(1_000, ttlMs)).toISOString();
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
    .get(id) as { value: string; expires_at: string | number } | undefined;
  if (!row) return undefined;
  if (runtimeExpiryMs(row.expires_at) <= Date.now()) {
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

export function purgeExpiredAbdmRuntimeState(): void {
  ensureTable();
  const rows = getDb().prepare("SELECT key, expires_at FROM abdm_runtime_state").all() as Array<{
    key: string;
    expires_at: string | number;
  }>;
  const now = Date.now();
  for (const row of rows) {
    if (runtimeExpiryMs(row.expires_at) <= now) {
      getDb().prepare("DELETE FROM abdm_runtime_state WHERE key = ?").run(row.key);
    }
  }
}

export function listAbdmRuntimeStateKeys(prefix: string): string[] {
  const start = String(prefix || "").trim();
  if (!start) return [];
  purgeExpiredAbdmRuntimeState();
  const rows = getDb()
    .prepare("SELECT key FROM abdm_runtime_state WHERE key LIKE ?")
    .all(`${start}%`) as Array<{ key: string }>;
  return rows.map((row) => String(row.key || "")).filter(Boolean);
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
  abhaNumber: string;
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
  privateKey: string;
  publicKey: string;
  nonce: string;
  consentId: string;
};

export type DiscoveredCareContext = {
  tenantId: string;
  facilityId: string;
  patientId: string;
  patientReference: string;
  display: string;
  careContexts: Array<{ referenceNumber: string; display: string }>;
};
