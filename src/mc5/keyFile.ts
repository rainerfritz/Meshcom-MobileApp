// Password protected key file: moves the own Ed25519 key between this app and McApp (Python, built from the
// same vectors in testdata/key_file_vectors.json).
//
// FORMAT (fixed). UTF-8 JSON object, at most 4096 bytes, fields in any order when reading, unknown fields ignored,
// a duplicate field takes the last value (JSON.parse):
//   {"type":"meshcom-mc5-key","v":1,"call":"DK5EN-1","created":1797731009,"pub":"<64 hex, lower case>",
//    "kdf":"pbkdf2-sha256","rounds":600000,"salt":"<base64, 16 bytes>","iv":"<base64, 12 bytes>",
//    "data":"<base64, 32 byte seed + 16 byte tag>"}
// - call: 1 to 12 bytes of [A-Z0-9/-]. created: integer 0..2^32-1 (UTC seconds). pub: public key of the seed.
// - Key = PBKDF2-HMAC-SHA256(UTF-8 of the password after Unicode NFKC, salt, 600000 rounds, 32 bytes).
// - AES-256-GCM, 12 byte iv, 16 byte tag appended to the cipher text, plain text = the 32 byte seed.
// - Additional data = UTF-8 of the strings type, v, call, created, pub, kdf, rounds, in this order, joined with
//   "\n" (numbers in decimal, no padding). So a changed call, created or pub makes decryption fail.
// - Base64: standard alphabet, with padding, canonical (no stray bits, no white space).
// - After decryption the public key of the seed must equal pub.
// Refused before any key derivation: see checkHead. Rounds must be exactly 600000, never read from the file as a cost.
//
// Reasons: not_a_key_file (too long, not a JSON object, type missing or wrong, fields missing), newer (v > 1),
// damaged (any other field wrong, or the seed does not give pub), wrong_password (GCM failed). GCM failing cannot be
// told from a changed file (cipher text, salt, iv or a header field): both are reported as wrong_password.
// Error messages carry only the reason, never the password, the seed or parts of the file.
import { gcm } from "@noble/ciphers/aes.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { b64ToBytes, bytesToB64 } from "../DBservices/mc5/b64";
import { fingerprint, fromHex, keyPairFromSeed, SEED_BYTES, toHex } from "./proof";
import type { KeyPair } from "./types";

export const KEY_FILE_MAX_BYTES = 4096;
export const KEY_FILE_ROUNDS = 600_000;
export const PASSWORD_MIN = 12;

const TYPE = "meshcom-mc5-key";
const KDF = "pbkdf2-sha256";
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const CALL_RE = /^[A-Z0-9/-]{1,12}$/;
const PUB_RE = /^[0-9a-f]{64}$/;

export interface KeyFileContent {
  call: string;
  created: number;
  pair: KeyPair;
}
export type KeyFileErrorReason = "not_a_key_file" | "newer" | "damaged" | "wrong_password" | "password_short";

export class KeyFileError extends Error {
  constructor(readonly reason: KeyFileErrorReason) {
    super(`key file: ${reason}`);
    this.name = "KeyFileError";
  }
}

interface Head {
  call: string;
  created: number;
  pub: string;
  salt: Uint8Array;
  iv: Uint8Array;
  data: Uint8Array;
}

const encoder = new TextEncoder();

/** At least 12 characters (code points after NFKC), not only white space. */
export function passwordProblem(password: string): "password_short" | null {
  const norm = password.normalize("NFKC");
  if (norm.trim() === "") return "password_short";
  return Array.from(norm).length >= PASSWORD_MIN ? null : "password_short";
}

export const keyFileName = (call: string): string => {
  const clean = String(call).replace(/[^A-Z0-9-]/g, "");
  return clean === "" ? "meshcom-key.json" : `meshcom-key-${clean}.json`;
};

function isInt(v: unknown, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
}

function own(obj: object, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key) ? (obj as Record<string, unknown>)[key] : undefined;
}

function parseObject(text: string): object {
  if (typeof text !== "string" || encoder.encode(text).length > KEY_FILE_MAX_BYTES) throw new KeyFileError("not_a_key_file");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new KeyFileError("not_a_key_file");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new KeyFileError("not_a_key_file");
  if (own(value, "type") !== TYPE) throw new KeyFileError("not_a_key_file");
  return value;
}

function checkHead(obj: object): Head {
  const v = own(obj, "v");
  if (typeof v !== "number" || !Number.isInteger(v)) throw new KeyFileError("not_a_key_file");
  if (v > 1) throw new KeyFileError("newer");
  if (v !== 1) throw new KeyFileError("damaged");
  const call = own(obj, "call");
  const created = own(obj, "created");
  const pub = own(obj, "pub");
  if (typeof call !== "string" || !CALL_RE.test(call)) throw new KeyFileError("damaged");
  if (!isInt(created, 0xffffffff)) throw new KeyFileError("damaged");
  if (typeof pub !== "string" || !PUB_RE.test(pub)) throw new KeyFileError("damaged");
  if (own(obj, "kdf") !== KDF || own(obj, "rounds") !== KEY_FILE_ROUNDS) throw new KeyFileError("damaged");
  const salt = field(obj, "salt", SALT_BYTES);
  const iv = field(obj, "iv", IV_BYTES);
  const data = field(obj, "data", SEED_BYTES + TAG_BYTES);
  return { call, created, pub, salt, iv, data };
}

function field(obj: object, name: string, length: number): Uint8Array {
  const text = own(obj, name);
  const bytes = typeof text === "string" ? b64ToBytes(text) : null;
  if (bytes === null || bytes.length !== length) throw new KeyFileError("damaged");
  return bytes;
}

function additionalData(h: { call: string; created: number; pub: string }): Uint8Array {
  return encoder.encode([TYPE, "1", h.call, String(h.created), h.pub, KDF, String(KEY_FILE_ROUNDS)].join("\n"));
}

/** Shown before the password is asked. Not authenticated: the file may still be changed. */
export function readKeyFileHead(text: string): { call: string; created: number; fingerprint: string } {
  const h = checkHead(parseObject(text));
  return { call: h.call, created: h.created, fingerprint: fingerprint(fromHex(h.pub)) };
}

async function deriveKey(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const pw = new Uint8Array(encoder.encode(password.normalize("NFKC")));
  try {
    const subtle = (globalThis.crypto as Crypto | undefined)?.subtle;
    if (subtle) {
      const base = await subtle.importKey("raw", pw, "PBKDF2", false, ["deriveBits"]);
      const bits = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations: KEY_FILE_ROUNDS }, base, 256);
      return new Uint8Array(bits);
    }
    return await pbkdf2Async(sha256, pw, salt, { c: KEY_FILE_ROUNDS, dkLen: 32 });
  } finally {
    pw.fill(0);
  }
}

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export async function writeKeyFile(
  c: KeyFileContent,
  password: string,
  random: (n: number) => Uint8Array = randomBytes,
): Promise<string> {
  if (passwordProblem(password) !== null) throw new KeyFileError("password_short");
  const pub = toHex(c.pair.publicKey);
  if (!CALL_RE.test(c.call) || !isInt(c.created, 0xffffffff) || !PUB_RE.test(pub)) throw new KeyFileError("damaged");
  const salt = random(SALT_BYTES);
  const iv = random(IV_BYTES);
  const key = await deriveKey(password, salt);
  try {
    const data = gcm(key, iv, additionalData({ call: c.call, created: c.created, pub })).encrypt(c.pair.seed);
    return JSON.stringify({
      type: TYPE,
      v: 1,
      call: c.call,
      created: c.created,
      pub,
      kdf: KDF,
      rounds: KEY_FILE_ROUNDS,
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      data: bytesToB64(data),
    });
  } finally {
    key.fill(0);
  }
}

export async function readKeyFile(text: string, password: string): Promise<KeyFileContent> {
  const h = checkHead(parseObject(text));
  if (passwordProblem(password) !== null) throw new KeyFileError("password_short");
  const key = await deriveKey(password, h.salt);
  let seed: Uint8Array | null = null;
  try {
    try {
      seed = gcm(key, h.iv, additionalData(h)).decrypt(h.data);
    } catch {
      throw new KeyFileError("wrong_password");
    }
    if (seed.length !== SEED_BYTES) throw new KeyFileError("damaged");
    const pair = keyPairFromSeed(seed);
    if (toHex(pair.publicKey) !== h.pub) {
      pair.seed.fill(0);
      throw new KeyFileError("damaged");
    }
    return { call: h.call, created: h.created, pair };
  } finally {
    key.fill(0);
    seed?.fill(0);
  }
}
