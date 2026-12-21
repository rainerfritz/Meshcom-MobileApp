// EMCOM signature: Ed25519 proofs for messages and key bodies. Contract: docs/mc5/mc5-app-api.md.
// Pure functions, no I/O, no logging: seeds and keys never leave this module except in return values.
// Integers are big endian. Message ids are unsigned 32 bit: every bit operation ends in `>>> 0`.
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import type { KeyBody, KeyPair, Proof, ProofItem } from "./types";

export const ID_MASK = 0xfffff3ff;
export const MAX_ITEMS = 10;
export const KEY_NUMBER_BYTES = 4;
export const HASH_BYTES = 8;
export const SIGNATURE_BYTES = 64;
export const PUBLIC_KEY_BYTES = 32;
export const SEED_BYTES = 32;
export const KEY_BODY_BYTES = 1 + 4 + PUBLIC_KEY_BYTES + SIGNATURE_BYTES;
export const MAX_CALL_BYTES = 40;
export const FLAG_REVOKED = 0x01;
const ITEM_BYTES = 4 + HASH_BYTES;
const HEAD_BYTES = KEY_NUMBER_BYTES + 4 + 1;
const U32_MAX = 0xffffffff;
const encoder = new TextEncoder();
const TAG_MESSAGE = encoder.encode("MC5E1");
const TAG_PROOF = encoder.encode("MC5P1");
const TAG_KEY = encoder.encode("MC5K1");

/** Malformed input: wrong type, wrong length, value out of range, text that is not UTF-8. */
export class ProofError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProofError";
  }
}

// --- input checks -------------------------------------------------------------------------------

function needBytes(value: unknown, size: number | null, what: string): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new ProofError(`${what} must be bytes`);
  if (size !== null && value.length !== size) {
    throw new ProofError(`${what} must be ${size} bytes, got ${value.length}`);
  }
  return value;
}

function needInt(value: unknown, high: number, what: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > high) {
    throw new ProofError(`${what} must be an integer from 0 to ${high}`);
  }
  return value;
}

function utf8(value: unknown, what: string, noNul: boolean): Uint8Array {
  if (typeof value !== "string") throw new ProofError(`${what} must be text`);
  // TextEncoder silently turns a lone surrogate into U+FFFD: refuse it instead.
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = value.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
      else throw new ProofError(`${what} is not valid UTF-8 text`);
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      throw new ProofError(`${what} is not valid UTF-8 text`);
    }
  }
  if (noNul && value.indexOf("\u0000") >= 0) throw new ProofError(`${what} must not contain a zero byte`);
  return encoder.encode(value);
}

/** The UTF-8 bytes of a callsign (1 to 40 bytes, no NUL); ProofError otherwise. */
export function callBytes(call: unknown): Uint8Array {
  const data = utf8(call, "callsign", true);
  if (data.length < 1 || data.length > MAX_CALL_BYTES) {
    throw new ProofError(`callsign must be 1 to ${MAX_CALL_BYTES} bytes`);
  }
  return data;
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, false);
  return out;
}

function readU32(data: Uint8Array, at: number): number {
  return new DataView(data.buffer, data.byteOffset, data.length).getUint32(at, false);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ZERO = new Uint8Array([0]);

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] as number).toString(16).padStart(2, "0");
  return out;
}

export function fromHex(hex: string): Uint8Array {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new ProofError("not a hex string");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

/** Drop bits 10 and 11 of a message id (a repeated personal message changes them). */
export function maskId(id: number): number {
  return (needInt(id, U32_MAX, "message id") & ID_MASK) >>> 0;
}

// --- keys ---------------------------------------------------------------------------------------

export function keyPairFromSeed(seed: Uint8Array): KeyPair {
  const data = Uint8Array.from(needBytes(seed, SEED_BYTES, "private key"));
  return { seed: data, publicKey: ed25519.getPublicKey(data) };
}

export function makeKeyPair(): KeyPair {
  const seed = new Uint8Array(SEED_BYTES);
  crypto.getRandomValues(seed);
  return keyPairFromSeed(seed);
}

export function keyNumber(pub: Uint8Array): Uint8Array {
  return sha256(needBytes(pub, PUBLIC_KEY_BYTES, "public key")).slice(0, KEY_NUMBER_BYTES);
}

/** First 8 bytes of SHA-256(public key) as 4 groups of 4 lowercase hex digits. */
export function fingerprint(pub: Uint8Array): string {
  const hex = toHex(sha256(needBytes(pub, PUBLIC_KEY_BYTES, "public key")).slice(0, 8));
  return [0, 4, 8, 12].map((i) => hex.slice(i, i + 4)).join(" ");
}

function sign(pair: KeyPair, data: Uint8Array): Uint8Array {
  return ed25519.sign(data, pair.seed);
}

// noble checks the equation times the cofactor 8, OpenSSL (McApp) checks it exactly. They agree when the
// public key and R have no torsion part, so a signature must have neither: both apps then show the same.
// Only the subgroup is tested here; how a point is written (canonical or not) is verify's own business.
function torsionFree(point: Uint8Array): boolean {
  try {
    return ed25519.Point.fromBytes(point, true).isTorsionFree();
  } catch {
    return false;
  }
}

function check(pub: Uint8Array, signature: Uint8Array, data: Uint8Array): boolean {
  if (pub.length !== PUBLIC_KEY_BYTES || signature.length !== SIGNATURE_BYTES) return false;
  if (isWeakKey(pub)) return false;
  try {
    if (!ed25519.verify(signature, data, pub, { zip215: false })) return false;
  } catch {
    return false;
  }
  // after the signature: junk pays one cheap check, only a valid signature pays for the subgroup tests
  return torsionFree(pub) && torsionFree(signature.subarray(0, PUBLIC_KEY_BYTES));
}

// y of the 8 points of small order, whatever the sign bit and whether or not the number is reduced.
const P = (1n << 255n) - 19n;
const Y8 = BigInt("0x" + "05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826");
const SMALL_ORDER_Y: readonly bigint[] = [0n, 1n, P - 1n, Y8, P - Y8];

/** A point of small order: anyone can write a signature such a key accepts for any message. */
export function isWeakKey(pub: Uint8Array): boolean {
  const data = needBytes(pub, PUBLIC_KEY_BYTES, "public key");
  let y = 0n;
  for (let i = PUBLIC_KEY_BYTES - 1; i >= 0; i--) y = (y << 8n) | BigInt(data[i] as number);
  y = (y & ((1n << 255n) - 1n)) % P;
  return SMALL_ORDER_Y.includes(y);
}

// --- messages -----------------------------------------------------------------------------------

/** The exact bytes hashed for a message (text without marker, part number and ACK request). */
export function messageHashInput(call: string, msgId: number, priority: number, dest: string, text: string): Uint8Array {
  return concat(
    TAG_MESSAGE, ZERO, callBytes(call), ZERO,
    u32(maskId(msgId)),
    new Uint8Array([needInt(priority, 255, "priority")]),
    utf8(dest, "destination", true), ZERO,
    utf8(text, "text", false),
  );
}

/** The 8 byte message hash. */
export function messageHash(call: string, msgId: number, priority: number, dest: string, text: string): Uint8Array {
  return sha256(messageHashInput(call, msgId, priority, dest, text)).slice(0, HASH_BYTES);
}

// --- proofs -------------------------------------------------------------------------------------

function itemsBytes(items: readonly ProofItem[]): Uint8Array {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) {
    throw new ProofError(`a proof covers 1 to ${MAX_ITEMS} messages`);
  }
  const parts: Uint8Array[] = [];
  for (const item of items) {
    parts.push(u32(maskId(item.msgId)), needBytes(item.hash, HASH_BYTES, "message hash"));
  }
  return concat(...parts);
}

/** The exact bytes a proof signs. */
export function proofSignedBytes(call: string, number: Uint8Array, utc: number, items: readonly ProofItem[]): Uint8Array {
  const packed = itemsBytes(items);
  return concat(
    TAG_PROOF, ZERO, callBytes(call), ZERO,
    needBytes(number, KEY_NUMBER_BYTES, "key number"),
    u32(needInt(utc, U32_MAX, "time")),
    new Uint8Array([items.length]),
    packed,
  );
}

/** Sign `items` (1 to 10) as `call` at `utcSeconds` and return the proof body. */
export function buildProofBody(pair: KeyPair, call: string, utcSeconds: number, items: ProofItem[]): Uint8Array {
  const number = keyNumber(pair.publicKey);
  const signature = sign(pair, proofSignedBytes(call, number, utcSeconds, items));
  return concat(number, u32(utcSeconds), new Uint8Array([items.length]), itemsBytes(items), signature);
}

/** Split a proof body. Exact length, ids masked; the signature is checked by `verifyProof`. */
export function parseProofBody(body: Uint8Array): Proof {
  const data = needBytes(body, null, "proof body");
  if (data.length < HEAD_BYTES + ITEM_BYTES + SIGNATURE_BYTES) throw new ProofError("proof body too short");
  const count = data[8] as number;
  if (count < 1 || count > MAX_ITEMS) throw new ProofError("proof count out of range");
  if (data.length !== HEAD_BYTES + ITEM_BYTES * count + SIGNATURE_BYTES) {
    throw new ProofError("proof body length does not match its count");
  }
  const items: ProofItem[] = [];
  for (let i = 0; i < count; i++) {
    const at = HEAD_BYTES + ITEM_BYTES * i;
    const msgId = readU32(data, at);
    if (((msgId & ~ID_MASK) >>> 0) !== 0) {
      throw new ProofError("message id in a proof must have bits 10 and 11 cleared");
    }
    items.push({ msgId, hash: data.slice(at + 4, at + ITEM_BYTES) });
  }
  return {
    keyNumber: data.slice(0, KEY_NUMBER_BYTES),
    utc: readU32(data, 4),
    items,
    signature: data.slice(data.length - SIGNATURE_BYTES),
  };
}

/** True iff `proof` was signed as `call` by `pub` (the key number must match too). */
export function verifyProof(call: string, proof: Proof, pub: Uint8Array): boolean {
  const number = keyNumber(pub);
  if (toHex(number) !== toHex(proof.keyNumber)) return false;
  return check(pub, proof.signature, proofSignedBytes(call, proof.keyNumber, proof.utc, proof.items));
}

// --- key bodies ---------------------------------------------------------------------------------

/** The exact bytes a key body signs. */
export function keySignedBytes(call: string, flags: number, created: number, pub: Uint8Array): Uint8Array {
  return concat(
    TAG_KEY, ZERO, callBytes(call), ZERO,
    new Uint8Array([needInt(flags, 255, "flags")]),
    u32(needInt(created, U32_MAX, "created time")),
    needBytes(pub, PUBLIC_KEY_BYTES, "public key"),
  );
}

/** The self-signed key body (101 bytes) for `call`; `revoked` withdraws the key. */
export function buildKeyBody(pair: KeyPair, call: string, createdSeconds: number, revoked = false): Uint8Array {
  const flags = revoked ? FLAG_REVOKED : 0;
  const signature = sign(pair, keySignedBytes(call, flags, createdSeconds, pair.publicKey));
  return concat(new Uint8Array([flags]), u32(createdSeconds), pair.publicKey, signature);
}

/** Split a key body (exactly 101 bytes); the self-signature is checked by `verifyKeyBody`. */
export function parseKeyBody(body: Uint8Array): KeyBody {
  const data = needBytes(body, KEY_BODY_BYTES, "key body");
  return {
    flags: data[0] as number,
    created: readU32(data, 1),
    publicKey: data.slice(5, 37),
    signature: data.slice(37),
  };
}

/** True iff the key signed its own flags, creation time and public key as `call`. */
export function verifyKeyBody(call: string, key: KeyBody): boolean {
  return check(key.publicKey, key.signature, keySignedBytes(call, key.flags, key.created, key.publicKey));
}
