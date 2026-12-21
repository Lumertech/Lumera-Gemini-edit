import { getDb } from "./db.ts";
import type { SqlDatabase } from "./sql-engine.ts";

/** A call stays with the gateway that first claimed it. After this, another VM may take a new call. */
export const VOICE_CALL_GATEWAY_TTL_MS = 20 * 60 * 1000;

export type VoiceCallGatewayClaim =
  | { status: "unscoped" }
  | { status: "owner"; gatewayKey: string; sdpAnswer: string }
  | { status: "foreign"; gatewayKey: string; sdpAnswer: string };

type GatewayRow = {
  gateway_key?: string;
  sdp_answer?: string;
  updated_at?: string;
  last_seen_at?: string;
};

function ensureVoiceCallGatewayTables(db: SqlDatabase) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS voice_call_gateways (
      call_id TEXT PRIMARY KEY,
      gateway_key TEXT NOT NULL,
      sdp_answer TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS voice_gateway_registry (
      gateway_key TEXT PRIMARY KEY,
      last_seen_at TEXT NOT NULL
    );
  `);
}

export function normalizeGatewayKey(value: string): string {
  let key = String(value || "").trim().toLowerCase();
  if (key.startsWith("::ffff:")) key = key.slice("::ffff:".length);
  return key;
}

function ipv4ToUint32(ip: string): number | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!match) return null;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  return (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
}

function inCidr(ipNum: number, baseIp: string, prefixBits: number): boolean {
  const base = ipv4ToUint32(baseIp);
  if (base === null) return false;
  const mask = prefixBits === 0 ? 0 : ((0xffffffff << (32 - prefixBits)) >>> 0);
  return (ipNum & mask) === (base & mask);
}

/**
 * Firebase Hosting (Fastly CDN + Google Frontend proxy pool) sits in front of
 * Cloud Run on www.mylumera.in. With Express `trust proxy = 1`, `req.ip` is the
 * rotating Google/Firebase proxy hop (e.g. 66.102.6.65, 74.125.212.170,
 * 192.178.15.64) rather than the voice gateway VM (34.46.39.52).
 * Note: 34.0.0.0/8 (customer GCE VMs) is intentionally NOT in this list.
 */
const TRUSTED_EDGE_PROXY_CIDRS: ReadonlyArray<readonly [string, number]> = [
  // Google Frontend / Firebase Hosting -> Cloud Run proxy ranges
  ["35.191.0.0", 16],
  ["66.102.0.0", 20],
  ["66.249.64.0", 19],
  ["74.125.0.0", 16],
  ["108.177.0.0", 17],
  ["130.211.0.0", 22],
  ["142.250.0.0", 15],
  ["172.217.0.0", 16],
  ["172.253.0.0", 16],
  ["173.194.0.0", 16],
  ["192.178.0.0", 15],
  ["209.85.128.0", 17],
  ["216.58.192.0", 19],
  ["216.239.32.0", 19],
  // Fastly CDN shield / edge nodes (Firebase Hosting CDN)
  ["146.75.0.0", 17],
  ["151.101.0.0", 16],
  ["199.232.0.0", 16],
];

export function isTrustedEdgeProxyIp(ip: string): boolean {
  const clean = normalizeGatewayKey(ip);
  const num = ipv4ToUint32(clean);
  if (num === null) return false;
  return TRUSTED_EDGE_PROXY_CIDRS.some(([base, bits]) => inCidr(num, base, bits));
}

function readHeaderString(
  req: {
    headers?: Record<string, string | string[] | undefined>;
    get?: (name: string) => string | undefined;
  },
  name: string
): string {
  if (typeof req.get === "function") {
    const val = req.get(name);
    if (typeof val === "string") return val;
  }
  const raw = req.headers?.[name.toLowerCase()];
  if (Array.isArray(raw)) return raw.join(", ");
  return typeof raw === "string" ? raw : "";
}

export function voiceGatewayKeyFromRequest(req: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  get?: (name: string) => string | undefined;
  socket?: { remoteAddress?: string | null };
}): string {
  const xffRaw = readHeaderString(req, "x-forwarded-for");
  if (xffRaw) {
    const chain = xffRaw
      .split(",")
      .map((entry) => normalizeGatewayKey(entry))
      .filter(Boolean);
    if (chain.length >= 2 && isTrustedEdgeProxyIp(chain[chain.length - 1])) {
      let idx = chain.length - 1;
      while (idx > 0 && isTrustedEdgeProxyIp(chain[idx])) {
        idx -= 1;
      }
      return chain[idx];
    }
  }
  return normalizeGatewayKey(req.ip || req.socket?.remoteAddress || "");
}

function fresh(updatedAt: string, now: number): boolean {
  const then = Date.parse(updatedAt);
  return Number.isFinite(then) && now - then < VOICE_CALL_GATEWAY_TTL_MS;
}

function readClaim(callId: string, db: SqlDatabase): GatewayRow | undefined {
  return db.prepare(
    "SELECT gateway_key, sdp_answer, updated_at FROM voice_call_gateways WHERE call_id = ?"
  ).get(callId) as GatewayRow | undefined;
}

/**
 * First gateway to present a call id owns it. A second instance is ignored so its
 * empty history cannot make Maya ask for the name again. The same gateway, or a
 * claim older than the TTL, may continue.
 */
export function claimVoiceCallGateway(
  callId: string,
  gatewayKey: string,
  now = Date.now(),
  db: SqlDatabase = getDb()
): VoiceCallGatewayClaim {
  const id = String(callId || "").trim();
  const key = normalizeGatewayKey(gatewayKey);
  if (!id || !key) return { status: "unscoped" };
  ensureVoiceCallGatewayTables(db);
  const iso = new Date(now).toISOString();
  const existing = readClaim(id, db);
  if (existing && fresh(String(existing.updated_at || ""), now)) {
    const owner = normalizeGatewayKey(String(existing.gateway_key || ""));
    if (owner === key) {
      db.prepare("UPDATE voice_call_gateways SET updated_at = ? WHERE call_id = ?").run(iso, id);
      return { status: "owner", gatewayKey: key, sdpAnswer: String(existing.sdp_answer || "") };
    }
    return { status: "foreign", gatewayKey: owner, sdpAnswer: String(existing.sdp_answer || "") };
  }
  if (!existing) {
    try {
      db.prepare(
        `INSERT INTO voice_call_gateways (call_id, gateway_key, sdp_answer, created_at, updated_at)
         VALUES (?, ?, '', ?, ?)`
      ).run(id, key, iso, iso);
      return { status: "owner", gatewayKey: key, sdpAnswer: "" };
    } catch {
      const raced = readClaim(id, db);
      const owner = normalizeGatewayKey(String(raced?.gateway_key || ""));
      if (owner && owner !== key) {
        return { status: "foreign", gatewayKey: owner, sdpAnswer: String(raced?.sdp_answer || "") };
      }
      return { status: "owner", gatewayKey: key, sdpAnswer: String(raced?.sdp_answer || "") };
    }
  }
  const taken = db.prepare(
    `UPDATE voice_call_gateways
     SET gateway_key = ?, sdp_answer = '', updated_at = ?
     WHERE call_id = ? AND updated_at = ?`
  ).run(key, iso, id, String(existing.updated_at || ""));
  if (Number(taken.changes) > 0) return { status: "owner", gatewayKey: key, sdpAnswer: "" };
  const current = readClaim(id, db);
  const owner = normalizeGatewayKey(String(current?.gateway_key || ""));
  if (owner === key) return { status: "owner", gatewayKey: key, sdpAnswer: String(current?.sdp_answer || "") };
  return { status: "foreign", gatewayKey: owner, sdpAnswer: String(current?.sdp_answer || "") };
}

export function saveCallGatewaySdp(
  callId: string,
  gatewayKey: string,
  sdpAnswer: string,
  now = Date.now(),
  db: SqlDatabase = getDb()
): void {
  const id = String(callId || "").trim();
  const key = normalizeGatewayKey(gatewayKey);
  const sdp = String(sdpAnswer || "");
  if (!id || !key || !sdp.trim()) return;
  ensureVoiceCallGatewayTables(db);
  db.prepare(
    "UPDATE voice_call_gateways SET sdp_answer = ?, updated_at = ? WHERE call_id = ? AND gateway_key = ?"
  ).run(sdp, new Date(now).toISOString(), id, key);
}

export function loadCallGatewaySdp(callId: string, now = Date.now(), db: SqlDatabase = getDb()): string {
  const id = String(callId || "").trim();
  if (!id) return "";
  ensureVoiceCallGatewayTables(db);
  const row = readClaim(id, db);
  if (!row || !fresh(String(row.updated_at || ""), now)) return "";
  return String(row.sdp_answer || "");
}

export function noteVoiceGatewaySeen(gatewayKey: string, now = Date.now(), db: SqlDatabase = getDb()): void {
  const key = normalizeGatewayKey(gatewayKey);
  if (!key) return;
  ensureVoiceCallGatewayTables(db);
  const iso = new Date(now).toISOString();
  db.prepare(
    "INSERT OR REPLACE INTO voice_gateway_registry (gateway_key, last_seen_at) VALUES (?, ?)"
  ).run(key, iso);
}

export function recentVoiceGateways(now = Date.now(), db: SqlDatabase = getDb()): Array<{ gatewayKey: string; lastSeenAt: string }> {
  ensureVoiceCallGatewayTables(db);
  const rows = db.prepare(
    "SELECT gateway_key, last_seen_at FROM voice_gateway_registry ORDER BY last_seen_at DESC"
  ).all() as GatewayRow[];
  const dayAgo = now - 24 * 60 * 60 * 1000;
  return rows
    .map((row) => ({
      gatewayKey: normalizeGatewayKey(String(row.gateway_key || "")),
      lastSeenAt: String(row.last_seen_at || ""),
    }))
    .filter((row) => row.gatewayKey && Date.parse(row.lastSeenAt) >= dayAgo);
}

export function resetVoiceCallGatewaysForTests(db: SqlDatabase = getDb()): void {
  ensureVoiceCallGatewayTables(db);
  db.prepare("DELETE FROM voice_call_gateways").run();
  db.prepare("DELETE FROM voice_gateway_registry").run();
}
