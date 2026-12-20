// Signatures that noble accepts (cofactored check, lenient encodings) but McApp (OpenSSL) does not.
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { describe, expect, it } from "vitest";
import {
  fromHex, keyNumber, keyPairFromSeed, keySignedBytes, parseKeyBody, parseProofBody, proofSignedBytes, verifyKeyBody, verifyProof,
} from "./proof";
import type { Proof } from "./types";

const CALL = "DK5EN-1";
const L = ed25519.Point.Fn.ORDER;
const SEED = new Uint8Array(32).fill(9);
const P = (1n << 255n) - 19n;
// Point of order 8 (y of the generator of the small subgroup).
const Y8 = 0x05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826n;

function le(value: bigint, size: number): Uint8Array {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) out[i] = Number((value >> BigInt(8 * i)) & 0xffn);
  return out;
}

function num(bytes: Uint8Array): bigint {
  let v = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i] as number);
  return v;
}

function cat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const T8 = ed25519.Point.fromBytes(le(Y8, 32));

interface Variant {
  /** Added to R (a point with torsion), or replaced R by this encoding (identity) */
  rTorsion?: boolean;
  rBytes?: Uint8Array; // replaces R; the signer then uses S = k * a, so R must be the identity
  pubTorsion?: boolean;
}

/** Ed25519 signing by hand so that the nonce point or the key can be tampered with. */
function signBy(seed: Uint8Array, msgOf: (pub: Uint8Array) => Uint8Array, v: Variant): { pub: Uint8Array; sig: Uint8Array } {
  const h = sha512(seed);
  const scalar = h.slice(0, 32);
  scalar[0] = (scalar[0] as number) & 248;
  scalar[31] = ((scalar[31] as number) & 127) | 64;
  const a = num(scalar) % L;
  const base = ed25519.getPublicKey(seed);
  const pub = v.pubTorsion === true ? ed25519.Point.fromBytes(base).add(T8).toBytes() : base;
  const msg = msgOf(pub);
  for (let counter = 0; ; counter++) {
    const r = num(sha512(cat(h.slice(32), msg, new Uint8Array([counter])))) % L;
    let rBytes: Uint8Array;
    if (v.rBytes !== undefined) rBytes = v.rBytes;
    else {
      const point = ed25519.Point.BASE.multiply(r);
      rBytes = (v.rTorsion === true ? point.add(T8) : point).toBytes();
    }
    const k = num(sha512(cat(rBytes, pub, msg))) % L;
    if (v.pubTorsion === true && k % 8n !== 0n) continue; // the torsion part of the key cancels out
    const s = v.rBytes !== undefined ? (k * a) % L : (r + k * a) % L;
    return { pub, sig: cat(rBytes, le(s, 32)) };
  }
}

function keyOf(sig: Uint8Array, pub: Uint8Array): ReturnType<typeof parseKeyBody> {
  return parseKeyBody(cat(new Uint8Array([0]), le(1000n, 4).reverse(), pub, sig));
}

function key(v: Variant) {
  const { pub, sig } = signBy(SEED, (p) => keySignedBytes(CALL, 0, 1000, p), v);
  return keyOf(sig, pub);
}

describe("strict verification (same answer as OpenSSL)", () => {
  it("accepts a hand made honest signature (the helper is right)", () => {
    expect(verifyKeyBody(CALL, key({}))).toBe(true);
  });

  it("refuses a nonce point with a torsion part (valid only with the cofactor)", () => {
    const k = key({ rTorsion: true });
    // noble itself accepts it: this is what makes the extra check necessary
    expect(ed25519.verify(k.signature, keySignedBytes(CALL, 0, 1000, k.publicKey), k.publicKey, { zip215: false })).toBe(true);
    expect(verifyKeyBody(CALL, k)).toBe(false);
  });

  it("refuses a public key with a torsion part", () => {
    const k = key({ pubTorsion: true });
    expect(ed25519.verify(k.signature, keySignedBytes(CALL, 0, 1000, k.publicKey), k.publicKey, { zip215: false })).toBe(true);
    expect(verifyKeyBody(CALL, k)).toBe(false);
  });

  it("refuses the same on proofs", () => {
    const items = [{ msgId: 0x1000, hash: new Uint8Array(8) }];
    const number = keyNumber(ed25519.getPublicKey(SEED));
    for (const v of [{}, { rTorsion: true }] as Variant[]) {
      const { pub, sig } = signBy(SEED, () => proofSignedBytes(CALL, number, 5, items), v);
      const proof: Proof = { keyNumber: number, utc: 5, items, signature: sig };
      expect(verifyProof(CALL, proof, pub)).toBe(v.rTorsion !== true);
    }
  });

  it("refuses a non canonical encoding of R (ZIP-215 would take it)", () => {
    const identity = new Uint8Array(32);
    identity[0] = 1;
    expect(verifyKeyBody(CALL, key({ rBytes: identity }))).toBe(true); // canonical identity: fine
    const unreduced = le(P + 1n, 32); // y = 1 written as p + 1
    expect(verifyKeyBody(CALL, key({ rBytes: unreduced }))).toBe(false);
  });

  it("checks the key number against the key, not only the signature", () => {
    const pair = keyPairFromSeed(SEED);
    const items = [{ msgId: 0x1000, hash: new Uint8Array(8) }];
    const wrong = fromHex("deadbeef");
    const { sig } = signBy(SEED, () => proofSignedBytes(CALL, wrong, 5, items), {});
    const proof = parseProofBody(cat(wrong, le(5n, 4).reverse(), new Uint8Array([1]), le(0x1000n, 4).reverse(), new Uint8Array(8), sig));
    expect(verifyProof(CALL, proof, pair.publicKey)).toBe(false);
    const right = keyNumber(pair.publicKey);
    const { sig: good } = signBy(SEED, () => proofSignedBytes(CALL, right, 5, items), {});
    const ok = parseProofBody(cat(right, le(5n, 4).reverse(), new Uint8Array([1]), le(0x1000n, 4).reverse(), new Uint8Array(8), good));
    expect(verifyProof(CALL, ok, pair.publicKey)).toBe(true);
  });
});
