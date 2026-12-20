import { describe, expect, it } from "vitest";
import vectorFile from "./testdata/proof_vectors.json";
import {
  ProofError, buildKeyBody, buildProofBody, fingerprint, fromHex, isWeakKey, keyNumber, keyPairFromSeed,
  makeKeyPair, maskId, messageHash, parseKeyBody, parseProofBody, toHex, verifyKeyBody, verifyProof,
} from "./proof";
import type { ProofItem } from "./types";

interface Msg { id: number; priority: number; destination: string; text: string; masked_id: number; hash_input_hex: string; hash: string }
interface Vec {
  name: string; kind: "proof" | "key"; test_private_seed: string; public_key: string; key_number: string;
  fingerprint: string; call: string; utc?: number; messages?: Msg[]; flags?: number; created?: number;
  signed_hex: string; signature: string; body_hex: string;
}
const vectors = vectorFile.vectors as Vec[];
const EXPECTED_VECTORS = 6;

function items(v: Vec): ProofItem[] {
  return (v.messages ?? []).map((m) => ({ msgId: m.masked_id, hash: fromHex(m.hash) }));
}

describe("proof vectors", () => {
  it("has every vector (none skipped silently)", () => {
    expect(vectors.length).toBe(EXPECTED_VECTORS);
  });

  for (const v of vectors) {
    describe(v.name, () => {
      const pair = keyPairFromSeed(fromHex(v.test_private_seed));
      it("derives key, number and fingerprint", () => {
        expect(toHex(pair.publicKey)).toBe(v.public_key);
        expect(toHex(keyNumber(pair.publicKey))).toBe(v.key_number);
        expect(fingerprint(pair.publicKey)).toBe(v.fingerprint);
      });

      if (v.kind === "proof") {
        it("hashes messages and masks ids", () => {
          for (const m of v.messages ?? []) {
            expect(maskId(m.id)).toBe(m.masked_id);
            expect(toHex(messageHash(v.call, m.id, m.priority, m.destination, m.text))).toBe(m.hash);
          }
        });
        it("builds the exact body, parses and verifies it", () => {
          const body = buildProofBody(pair, v.call, v.utc as number, items(v));
          expect(toHex(body)).toBe(v.body_hex);
          const proof = parseProofBody(fromHex(v.body_hex));
          expect(toHex(proof.signature)).toBe(v.signature);
          expect(proof.utc).toBe(v.utc);
          expect(verifyProof(v.call, proof, pair.publicKey)).toBe(true);
        });
        it("fails for another call, another key, every changed byte", () => {
          const body = fromHex(v.body_hex);
          const proof = parseProofBody(body);
          expect(verifyProof(v.call + "X", proof, pair.publicKey)).toBe(false);
          expect(verifyProof(v.call, proof, makeKeyPair().publicKey)).toBe(false);
          let tested = 0;
          for (let i = 0; i < body.length; i++) {
            const bad = body.slice();
            bad[i] = (bad[i] as number) ^ 0x01;
            tested++;
            let ok: boolean;
            try {
              ok = verifyProof(v.call, parseProofBody(bad), pair.publicKey);
            } catch (e) {
              expect(e).toBeInstanceOf(ProofError);
              ok = false;
            }
            expect(ok, `byte ${i}`).toBe(false);
          }
          expect(tested).toBe(body.length);
        });
      } else {
        it("builds the exact key body, parses and verifies it", () => {
          const body = buildKeyBody(pair, v.call, v.created as number, (v.flags as number) === 1);
          expect(toHex(body)).toBe(v.body_hex);
          const key = parseKeyBody(fromHex(v.body_hex));
          expect(key.flags).toBe(v.flags);
          expect(key.created).toBe(v.created);
          expect(toHex(key.signature)).toBe(v.signature);
          expect(verifyKeyBody(v.call, key)).toBe(true);
          expect(verifyKeyBody(v.call + "X", key)).toBe(false);
        });
        it("fails for every changed byte", () => {
          const body = fromHex(v.body_hex);
          expect(body.length).toBe(101);
          for (let i = 0; i < body.length; i++) {
            const bad = body.slice();
            bad[i] = (bad[i] as number) ^ 0x80;
            expect(verifyKeyBody(v.call, parseKeyBody(bad)), `byte ${i}`).toBe(false);
          }
        });
      }
    });
  }
});

describe("inputs", () => {
  it("masks ids as unsigned 32 bit", () => {
    expect(maskId(0xffffffff)).toBe(0xfffff3ff);
    expect(maskId(0xfffff3ff)).toBe(0xfffff3ff);
    expect(maskId(0x0c00)).toBe(0);
    expect(() => maskId(-1)).toThrow(ProofError);
    expect(() => maskId(2 ** 32)).toThrow(ProofError);
    expect(() => maskId(1.5)).toThrow(ProofError);
  });

  it("refuses a proof body with bit 10 or 11 set, bad counts and lengths", () => {
    const pair = makeKeyPair();
    const hash = new Uint8Array(8);
    const body = buildProofBody(pair, "DK5EN-1", 1000, [{ msgId: 0x1000, hash }]);
    for (const bit of [0x0400, 0x0800]) {
      const bad = body.slice();
      bad[11] = (bad[11] as number) | (bit >> 8);
      expect(() => parseProofBody(bad)).toThrow(ProofError);
    }
    expect(() => parseProofBody(body.slice(0, body.length - 1))).toThrow(ProofError);
    expect(() => parseProofBody(new Uint8Array(10))).toThrow(ProofError);
    const zero = body.slice();
    zero[8] = 0;
    expect(() => parseProofBody(zero)).toThrow(ProofError);
    expect(() => buildProofBody(pair, "DK5EN-1", 1, [])).toThrow(ProofError);
    const eleven = Array.from({ length: 11 }, () => ({ msgId: 0, hash }));
    expect(() => buildProofBody(pair, "DK5EN-1", 1, eleven)).toThrow(ProofError);
    expect(() => parseKeyBody(new Uint8Array(100))).toThrow(ProofError);
  });

  it("refuses bad calls and lone surrogates", () => {
    expect(() => messageHash("", 1, 0, "A", "t")).toThrow(ProofError);
    expect(() => messageHash("A\u0000B", 1, 0, "A", "t")).toThrow(ProofError);
    expect(() => messageHash("A", 1, 0, "A", "\ud800")).toThrow(ProofError);
    expect(() => messageHash("A".repeat(41), 1, 0, "A", "t")).toThrow(ProofError);
  });

  it("makes distinct random key pairs that round trip", () => {
    const a = makeKeyPair();
    const b = makeKeyPair();
    expect(toHex(a.seed)).not.toBe(toHex(b.seed));
    expect(toHex(keyPairFromSeed(a.seed).publicKey)).toBe(toHex(a.publicKey));
    expect(() => keyPairFromSeed(new Uint8Array(31))).toThrow(ProofError);
  });
});

describe("small order keys", () => {
  const P = (1n << 255n) - 19n;
  const y8 = BigInt("0x05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826");
  const ys = [0n, 1n, P - 1n, y8, P - y8];
  const encode = (y: bigint, sign: number): Uint8Array => {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) out[i] = Number((y >> BigInt(8 * i)) & 0xffn);
    out[31] = (out[31] as number) | (sign << 7);
    return out;
  };

  it("refuses all 8 points and every non-canonical form", () => {
    let count = 0;
    for (const y of ys) {
      for (const sign of [0, 1]) {
        expect(isWeakKey(encode(y, sign)), `y=${y} s=${sign}`).toBe(true);
        count++;
        if (y < 19n) {
          expect(isWeakKey(encode(y + P, sign))).toBe(true); // not reduced
          count++;
        }
      }
    }
    // 5 y values x 2 signs = 10 canonical encodings (8 distinct points), plus 4 unreduced forms (y=0, y=1)
    expect(count).toBe(10 + 4);
    expect(isWeakKey(new Uint8Array(32))).toBe(true);
    expect(isWeakKey(makeKeyPair().publicKey)).toBe(false);
  });

  it("never verifies a signature of a small order key", () => {
    const call = "DK5EN-1";
    const weak = new Uint8Array(32);
    weak[0] = 1; // identity point
    const sig = new Uint8Array(64);
    sig[0] = 1; // R = identity, S = 0: valid for any message under a lax check
    const body = new Uint8Array(101);
    body.set(weak, 5);
    body.set(sig, 37);
    expect(verifyKeyBody(call, parseKeyBody(body))).toBe(false);
    const number = keyNumber(weak);
    const proof = { keyNumber: number, utc: 1, items: [{ msgId: 0, hash: new Uint8Array(8) }], signature: sig };
    expect(verifyProof(call, proof, weak)).toBe(false);
  });
});
