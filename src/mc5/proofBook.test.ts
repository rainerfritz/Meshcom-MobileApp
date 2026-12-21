import { describe, expect, it } from "vitest";
import { ProofBook, WINDOW_SECONDS } from "./proofBook";
import { ProofError, buildProofBody, makeKeyPair, toHex } from "./proof";
import { CALL, T0, addMsg, hashOf, keyBody, proofFor, setup } from "./proofBookKit";
import type { KeyPair } from "./types";

describe("ProofBook arrival order", () => {
  for (const order of ["message first", "proof first"] as const) {
    const feed = (f: { book: ProofBook; pair: KeyPair }): Uint8Array => {
      let hash: Uint8Array;
      if (order === "message first") {
        hash = addMsg(f.book, 5000, "hi");
        expect(f.book.addProof(CALL, proofFor(f.pair, 5000, "hi"))).toBe(true);
      } else {
        expect(f.book.addProof(CALL, proofFor(f.pair, 5000, "hi"))).toBe(true);
        hash = addMsg(f.book, 5000, "hi");
      }
      return hash;
    };
    const keyed = (): { book: ProofBook; pair: KeyPair } => {
      const f = setup();
      f.book.addKey(CALL, keyBody(f.pair));
      return f;
    };

    it(`${order}: signed, unknown then confirmed`, () => {
      const f = keyed();
      const hash = feed(f);
      const pubHex = toHex(f.pair.publicKey);
      const s = f.book.state(CALL, 5000, hash);
      expect(s).toMatchObject({ state: "signed_unknown", old: false, publicKeyHex: pubHex });
      expect(s.keyNumberHex).toHaveLength(8);
      f.book.confirmKey(CALL, f.pair.publicKey);
      expect(f.book.state(CALL, 5000, hash).state).toBe("confirmed");
      f.book.unconfirmKey(CALL);
      expect(f.book.state(CALL, 5000, hash).state).toBe("signed_unknown");
    });

    it(`${order}: the id matches with bits 10 and 11 ignored`, () => {
      const f = keyed();
      const hash = feed(f);
      expect(f.book.state(CALL, 5000 | 0x0c00, hash).state).toBe("signed_unknown");
      expect(f.book.state(CALL, 5000 | 0x0400, hash).state).toBe("signed_unknown");
      expect(f.book.state(CALL, 5000 ^ 0x4000, hash).state).toBe("not_signed");
    });

    it(`${order}: a text change is not signed`, () => {
      const f = keyed();
      const changed = addMsg(f.book, 5000, "changed");
      f.book.addProof(CALL, proofFor(f.pair, 5000, "hi"));
      expect(f.book.state(CALL, 5000, changed).state).toBe("not_signed");
    });

    it(`${order}: key arrives last`, () => {
      const f = setup();
      const hash = feed(f);
      expect(f.book.state(CALL, 5000, hash).state).toBe("not_signed");
      expect(f.book.addKey(CALL, keyBody(f.pair))).toBe(true);
      expect(f.book.state(CALL, 5000, hash).state).toBe("signed_unknown");
    });
  }
});

describe("ProofBook rules", () => {
  it("a proof that does not verify leaves no trace", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const hash = addMsg(book, 7000, "hi");
    const body = proofFor(pair, 7000, "hi");
    const bad = body.slice();
    bad[bad.length - 1] = (bad[bad.length - 1] as number) ^ 1;
    expect(book.addProof(CALL, bad)).toBe(false);
    expect(book.state(CALL, 7000, hash).state).toBe("not_signed");
    expect(book.addProof("DK5EN-2", body)).toBe(true); // other sender: held, key unknown, no effect here
    expect(book.state(CALL, 7000, hash).state).toBe("not_signed");
    expect(book.addProof(CALL, body)).toBe(true); // the junk took no replay slot
    expect(book.addProof(CALL, body)).toBe(false); // replay
    expect(book.state(CALL, 7000, hash).state).toBe("signed_unknown");
  });

  it("an old proof (more than 30 minutes off) is never confirmed", () => {
    for (const offset of [-(WINDOW_SECONDS + 1), WINDOW_SECONDS + 1]) {
      const { book, pair } = setup();
      book.addKey(CALL, keyBody(pair));
      book.confirmKey(CALL, pair.publicKey);
      const hash = addMsg(book, 100, "x");
      book.addProof(CALL, proofFor(pair, 100, "x", T0 + offset));
      expect(book.state(CALL, 100, hash)).toMatchObject({ state: "signed_unknown", old: true });
    }
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey);
    const hash = addMsg(book, 100, "x");
    book.addProof(CALL, proofFor(pair, 100, "x", T0 + WINDOW_SECONDS));
    expect(book.state(CALL, 100, hash)).toMatchObject({ state: "confirmed", old: false });
  });

  it("an old proof of an unconfirmed key is old too, and a fresh proof beats an old one", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const hash = addMsg(book, 100, "x");
    book.addProof(CALL, proofFor(pair, 100, "x", T0 - WINDOW_SECONDS - 5));
    expect(book.state(CALL, 100, hash)).toMatchObject({ state: "signed_unknown", old: true });
    book.addProof(CALL, proofFor(pair, 100, "x", T0 - 5));
    expect(book.state(CALL, 100, hash)).toMatchObject({ state: "signed_unknown", old: false });
  });

  it("a valid proof of the confirmed key always wins, in both orders", () => {
    for (const confirmedFirst of [true, false]) {
      const { book, pair } = setup();
      const other = makeKeyPair();
      book.addKey(CALL, keyBody(pair));
      book.addKey(CALL, keyBody(other));
      book.confirmKey(CALL, pair.publicKey);
      const hash = addMsg(book, 300, "x");
      const good = proofFor(pair, 300, "x");
      const foreign = proofFor(other, 300, "x");
      if (confirmedFirst) {
        book.addProof(CALL, good);
        book.addProof(CALL, foreign);
      } else {
        book.addProof(CALL, foreign);
        book.addProof(CALL, good);
      }
      expect(book.state(CALL, 300, hash)).toMatchObject({ state: "confirmed", publicKeyHex: toHex(pair.publicKey) });
    }
  });

  it("a proof of another key than the confirmed one is a wrong key", () => {
    const { book, pair } = setup();
    const other = makeKeyPair();
    book.addKey(CALL, keyBody(pair));
    book.addKey(CALL, keyBody(other));
    book.confirmKey(CALL, pair.publicKey);
    const hash = addMsg(book, 300, "x");
    book.addProof(CALL, proofFor(other, 300, "x"));
    expect(book.state(CALL, 300, hash)).toMatchObject({ state: "wrong_key", publicKeyHex: toHex(other.publicKey) });
  });

  it("a wrong key is a warning: it ranks above signed, unknown and old, and keeps its own old flag", () => {
    // revoked key R (still the confirmed one), next key N unconfirmed: R's proof warns, N's proof is only "signed"
    for (const order of [0, 1, 2]) {
      const { book, pair: r } = setup();
      const n = makeKeyPair();
      book.addKey(CALL, keyBody(r));
      book.addKey(CALL, keyBody(n));
      book.confirmKey(CALL, r.publicKey);
      book.addKey(CALL, keyBody(r, CALL, T0 + 1, true));
      const hash = addMsg(book, 900, "x");
      const old = proofFor(r, 900, "x", T0 - WINDOW_SECONDS - 5);
      const fresh = proofFor(n, 900, "x");
      const stale = proofFor(n, 900, "x", T0 - WINDOW_SECONDS - 9);
      const list = [old, fresh, stale];
      if (order === 1) list.reverse();
      if (order === 2) list.push(list.shift() as Uint8Array);
      for (const b of list) expect(book.addProof(CALL, b)).toBe(true);
      expect(book.state(CALL, 900, hash)).toMatchObject({ state: "wrong_key", old: true, publicKeyHex: toHex(r.publicKey) });
    }
  });

  it("a fresh signed proof ranks above an old one for the same message (both unconfirmed)", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const hash = addMsg(book, 901, "x");
    book.addProof(CALL, proofFor(pair, 901, "x", T0 - WINDOW_SECONDS - 5));
    book.addProof(CALL, proofFor(pair, 901, "x", T0 - 1));
    expect(book.state(CALL, 901, hash)).toMatchObject({ state: "signed_unknown", old: false });
  });

  it("a revoked key never counts as confirmed, in both orders; the next key can be confirmed", () => {
    for (const revokeFirst of [true, false]) {
      const { book, pair } = setup();
      const next = makeKeyPair();
      book.addKey(CALL, keyBody(pair));
      book.confirmKey(CALL, pair.publicKey);
      const hash = addMsg(book, 400, "x");
      const revoke = keyBody(pair, CALL, T0 + 5, true);
      if (revokeFirst) {
        expect(book.addKey(CALL, revoke)).toBe(true);
        book.addProof(CALL, proofFor(pair, 400, "x"));
      } else {
        book.addProof(CALL, proofFor(pair, 400, "x"));
        expect(book.state(CALL, 400, hash).state).toBe("confirmed");
        book.addKey(CALL, revoke);
      }
      expect(book.state(CALL, 400, hash).state).toBe("wrong_key");
      book.addKey(CALL, keyBody(pair)); // an unflagged copy does not undo it
      expect(book.state(CALL, 400, hash).state).toBe("wrong_key");
      book.addKey(CALL, keyBody(next, CALL, T0 + 10));
      book.confirmKey(CALL, next.publicKey);
      const hash2 = addMsg(book, 401, "y");
      book.addProof(CALL, proofFor(next, 401, "y"));
      expect(book.state(CALL, 401, hash2).state).toBe("confirmed");
      expect(book.state(CALL, 400, hash).state).toBe("wrong_key");
    }
  });

  it("while the revoked key is still the confirmed one, the next key is not a wrong key", () => {
    // same as McApp's book (proof.py): the revoked confirmation is kept, the user confirms the next key later
    const { book, pair } = setup();
    const next = makeKeyPair();
    book.addKey(CALL, keyBody(pair));
    book.addKey(CALL, keyBody(next));
    book.confirmKey(CALL, pair.publicKey);
    book.addKey(CALL, keyBody(pair, CALL, T0 + 5, true));
    expect(toHex(book.confirmedKey(CALL) as Uint8Array)).toBe(toHex(pair.publicKey));
    const hash = addMsg(book, 402, "z");
    book.addProof(CALL, proofFor(next, 402, "z"));
    expect(book.state(CALL, 402, hash)).toMatchObject({ state: "signed_unknown", publicKeyHex: toHex(next.publicKey) });
    book.confirmKey(CALL, next.publicKey);
    expect(book.state(CALL, 402, hash).state).toBe("confirmed");
  });

  it("refuses forged keys and unknown confirmations", () => {
    const { book, pair } = setup();
    const body = keyBody(pair);
    expect(book.addKey("DK5EN-2", body)).toBe(false);
    expect(book.knownKeys("DK5EN-2")).toEqual([]);
    expect(() => book.confirmKey(CALL, pair.publicKey)).toThrow(ProofError);
    expect(book.addKey(CALL, body)).toBe(true);
    expect(book.knownKeys(CALL).map((k) => toHex(k.publicKey))).toEqual([toHex(pair.publicKey)]);
    expect(book.confirmedKey(CALL)).toBeNull();
    expect(() => book.confirmKey(CALL, makeKeyPair().publicKey)).toThrow(ProofError);
    book.confirmKey(CALL, pair.publicKey);
    expect(toHex(book.confirmedKey(CALL) as Uint8Array)).toBe(toHex(pair.publicKey));
  });

  it("forgets messages and proofs after 30 minutes", () => {
    const { book, now, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const hash = addMsg(book, 500, "x");
    book.addProof(CALL, proofFor(pair, 500, "x"));
    now.t = T0 + WINDOW_SECONDS;
    expect(book.state(CALL, 500, hash).state).toBe("signed_unknown");
    now.t = T0 + WINDOW_SECONDS + 1;
    expect(book.state(CALL, 500, hash).state).toBe("not_signed");
  });

  it("checks the callsign like addKey: empty, NUL, too long; bad hashes too", () => {
    const { book, pair } = setup();
    const body = proofFor(pair, 1, "x");
    const hash = hashOf(1, "x");
    for (const bad of ["", "A\u0000B", "A".repeat(41)]) {
      expect(() => book.addKey(bad, keyBody(pair, CALL))).toThrow(ProofError);
      expect(() => book.addProof(bad, body), JSON.stringify(bad)).toThrow(ProofError);
      expect(() => book.addMessage(bad, 1, hash)).toThrow(ProofError);
      expect(() => book.state(bad, 1, hash)).toThrow(ProofError);
      expect(() => book.confirmKey(bad, pair.publicKey)).toThrow(ProofError);
    }
    expect(() => book.addMessage(CALL, 1, new Uint8Array(7))).toThrow(ProofError);
    expect(() => book.state(CALL, 1, new Uint8Array(9))).toThrow(ProofError);
    expect(() => book.addProof(CALL, buildProofBody(pair, CALL, T0, [{ msgId: 0, hash }]).slice(1))).toThrow(ProofError);
  });
});
