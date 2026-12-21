/**
 * ABDM Fidelius health-data encryption.
 * Curve25519 Weierstrass ECDH, XOR nonces, HKDF-SHA256, AES-256-GCM.
 * Public keys travel as base64 X.509 SubjectPublicKeyInfo.
 */

import crypto from "node:crypto";

const P = 0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffedn;
const A = 0x2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa984914a144n;
const B = 0x7b425ed097b425ed097b425ed097b425ed097b425ed097b4260b5e9c7710c864n;
const N = 0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3edn;
const GX = 0x2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaad245an;
const GY = 0x20ae19a1b8a086b4e01edd2c7748d14c923d4d7e6d7c61b229e9c5a27eced3d9n;
/** BouncyCastle / Fidelius curve25519 OID 1.3.6.1.4.1.3029.1.5.1 */
const CURVE25519_OID = Buffer.from("060a2b060104019755010501", "hex");
const EC_PUBLIC_KEY_OID = Buffer.from("06072a8648ce3d0201", "hex");

type Point = { x: bigint; y: bigint } | null;

function mod(n: bigint, m = P): bigint {
  const r = n % m;
  return r >= 0n ? r : r + m;
}

function inv(n: bigint, m = P): bigint {
  let a = mod(n, m);
  let b = m;
  let x0 = 0n;
  let x1 = 1n;
  while (a > 1n) {
    const q = a / b;
    [a, b] = [b, a % b];
    [x0, x1] = [x1 - q * x0, x0];
  }
  return mod(x1, m);
}

function add(p: Point, q: Point): Point {
  if (!p) return q;
  if (!q) return p;
  if (p.x === q.x && mod(p.y + q.y) === 0n) return null;
  let lam: bigint;
  if (p.x === q.x && p.y === q.y) {
    lam = mod((3n * p.x * p.x + A) * inv(2n * p.y));
  } else {
    lam = mod((q.y - p.y) * inv(q.x - p.x));
  }
  const x = mod(lam * lam - p.x - q.x);
  const y = mod(lam * (p.x - x) - p.y);
  return { x, y };
}

function mul(k: bigint, point: Point): Point {
  let n = mod(k, N);
  let acc: Point = null;
  let cur = point;
  while (n > 0n) {
    if (n & 1n) acc = add(acc, cur);
    cur = add(cur, cur);
    n >>= 1n;
  }
  return acc;
}

function encodeUncompressed(point: Point): Buffer {
  if (!point) throw new Error("invalid curve point");
  const x = Buffer.from(point.x.toString(16).padStart(64, "0"), "hex");
  const y = Buffer.from(point.y.toString(16).padStart(64, "0"), "hex");
  return Buffer.concat([Buffer.from([0x04]), x, y]);
}

function decodeUncompressed(raw: Buffer): Point {
  if (raw.length !== 65 || raw[0] !== 0x04) throw new Error("unsupported public key encoding");
  return { x: BigInt("0x" + raw.subarray(1, 33).toString("hex")), y: BigInt("0x" + raw.subarray(33).toString("hex")) };
}

function derLen(len: number): Buffer {
  if (len < 128) return Buffer.from([len]);
  return Buffer.from([0x81, len]);
}

function encodeSpki(point: Point): string {
  const uncompressed = encodeUncompressed(point);
  const algBody = Buffer.concat([EC_PUBLIC_KEY_OID, CURVE25519_OID]);
  const alg = Buffer.concat([Buffer.from([0x30]), derLen(algBody.length), algBody]);
  const bitString = Buffer.concat([Buffer.from([0x03]), derLen(uncompressed.length + 1), Buffer.from([0x00]), uncompressed]);
  const spki = Buffer.concat([Buffer.from([0x30]), derLen(alg.length + bitString.length), alg, bitString]);
  return spki.toString("base64");
}

function decodePublicKey(value: string): Point {
  const raw = Buffer.from(String(value || "").trim(), "base64");
  if (raw.length === 65 && raw[0] === 0x04) return decodeUncompressed(raw);
  // SPKI ends with BIT STRING: 03 42 00 || 04 || X || Y
  if (raw.length >= 68 && raw[raw.length - 68] === 0x03 && raw[raw.length - 66] === 0x00 && raw[raw.length - 65] === 0x04) {
    return decodeUncompressed(raw.subarray(raw.length - 65));
  }
  throw new Error("unable to decode Curve25519 public key");
}

function randomScalar(): bigint {
  while (true) {
    const candidate = BigInt("0x" + crypto.randomBytes(32).toString("hex")) % N;
    if (candidate > 0n) return candidate;
  }
}

export type FideliusKeyMaterial = {
  privateKey: string;
  publicKey: string;
  nonce: string;
};

export function generateFideliusKeyMaterial(): FideliusKeyMaterial {
  const scalar = randomScalar();
  const point = mul(scalar, { x: GX, y: GY });
  return {
    privateKey: scalar.toString(16).padStart(64, "0"),
    publicKey: encodeSpki(point),
    nonce: crypto.randomBytes(32).toString("base64"),
  };
}

function xorNonces(aB64: string, bB64: string): Buffer {
  const a = Buffer.from(aB64, "base64");
  const b = Buffer.from(bB64, "base64");
  if (a.length < 32 || b.length < 32) throw new Error("nonce must be 32 bytes");
  const out = Buffer.alloc(32);
  for (let i = 0; i < 32; i += 1) out[i] = a[i] ^ b[i];
  return out;
}

function sessionKey(sharedX: bigint, salt: Buffer): Buffer {
  const ikm = Buffer.from(sharedX.toString(16).padStart(64, "0"), "hex");
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.alloc(0), 32));
}

function sharedX(privateKeyHex: string, publicKeyB64: string): bigint {
  const point = mul(BigInt("0x" + privateKeyHex), decodePublicKey(publicKeyB64));
  if (!point) throw new Error("ECDH failed");
  return point.x;
}

export function encryptFidelius(opts: {
  plaintext: string;
  senderPrivateKey: string;
  requesterPublicKey: string;
  senderNonce: string;
  requesterNonce: string;
}): string {
  const xor = xorNonces(opts.senderNonce, opts.requesterNonce);
  const key = sessionKey(sharedX(opts.senderPrivateKey, opts.requesterPublicKey), xor.subarray(0, 20));
  const iv = xor.subarray(20, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(opts.plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return encrypted.toString("base64");
}

export function decryptFidelius(opts: {
  encryptedData: string;
  requesterPrivateKey: string;
  senderPublicKey: string;
  senderNonce: string;
  requesterNonce: string;
}): string {
  const xor = xorNonces(opts.senderNonce, opts.requesterNonce);
  const key = sessionKey(sharedX(opts.requesterPrivateKey, opts.senderPublicKey), xor.subarray(0, 20));
  const iv = xor.subarray(20, 32);
  const raw = Buffer.from(opts.encryptedData, "base64");
  const tag = raw.subarray(raw.length - 16);
  const data = raw.subarray(0, raw.length - 16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
