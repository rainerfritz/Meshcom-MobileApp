// state() must not verify signatures over and over: compare the items first, verify once per proof and key.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ verifyProof: 0 }));
vi.mock("./proof", async (importOriginal) => {
  const real = await importOriginal<typeof import("./proof")>();
  return {
    ...real,
    verifyProof: (...args: Parameters<typeof real.verifyProof>): boolean => {
      calls.verifyProof += 1;
      return real.verifyProof(...args);
    },
  };
});

import { MAX_PROOFS, ProofBook } from "./proofBook";
import { buildProofBody, makeKeyPair } from "./proof";
import { CALL, T0, addMsg, hashOf, keyBody } from "./proofBookKit";

beforeEach(() => {
  calls.verifyProof = 0;
});

describe("cost of state()", () => {
  it("never verifies a proof that does not name the message, and each match once", () => {
    const book = new ProofBook(() => T0);
    const pair = makeKeyPair();
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey); // confirmed proofs are not limited per callsign: 100 fit
    const hashes: Uint8Array[] = [];
    for (let i = 0; i < MAX_PROOFS; i++) {
      hashes.push(addMsg(book, i << 12, "m"));
      book.addProof(CALL, buildProofBody(pair, CALL, T0, [{ msgId: i << 12, hash: hashOf(i << 12, "m") }]));
    }
    calls.verifyProof = 0;
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < MAX_PROOFS; i++) expect(book.state(CALL, i << 12, hashes[i] as Uint8Array).state).toBe("confirmed");
    }
    expect(calls.verifyProof).toBe(0); // all verified when they came in, the answer is remembered
  });

  it("verifies a proof that waited for its key once, for the message it names, and not again", () => {
    const book = new ProofBook(() => T0);
    const pair = makeKeyPair();
    const hashes: Uint8Array[] = [];
    for (let i = 0; i < 10; i++) {
      hashes.push(addMsg(book, i << 12, "m"));
      book.addProof(CALL, buildProofBody(pair, CALL, T0, [{ msgId: i << 12, hash: hashOf(i << 12, "m") }]));
    }
    expect(calls.verifyProof).toBe(0); // key unknown: nothing to verify against
    book.addKey(CALL, keyBody(pair));
    const afterKey = calls.verifyProof;
    expect(afterKey).toBeLessThanOrEqual(10 + 1); // the held ones once each (and the key's own signature is not a proof)
    expect(book.state(CALL, 3 << 12, hashes[3] as Uint8Array).state).toBe("signed_unknown");
    expect(book.state(CALL, 3 << 12, hashes[3] as Uint8Array).state).toBe("signed_unknown");
    expect(calls.verifyProof).toBe(afterKey);
  });
});
