// What a stranger on the channel must not be able to do to the book, and what a revocation leaves behind.
import { describe, expect, it } from "vitest";
import { MAX_KEYS, MAX_KEYS_PER_CALL, MAX_PROOFS, ProofBook, WINDOW_SECONDS } from "./proofBook";
import { buildProofBody, keyNumber, makeKeyPair, toHex } from "./proof";
import { CALL, T0, addMsg, hashOf, keyBody, proofFor, setup } from "./proofBookKit";

describe("keys of a stranger", () => {
  it("self-made keys that are revoked do not lock the callsign, revoked at once or later", () => {
    for (const later of [false, true]) {
      const { book, pair } = setup();
      for (let i = 0; i < MAX_KEYS_PER_CALL; i++) {
        const junk = makeKeyPair();
        if (later) book.addKey(CALL, keyBody(junk));
        book.addKey(CALL, keyBody(junk, CALL, T0, true));
      }
      expect(book.addKey(CALL, keyBody(pair))).toBe(true);
      const hash = addMsg(book, 5000, "hi");
      book.addProof(CALL, proofFor(pair, 5000, "hi"));
      expect(book.state(CALL, 5000, hash).state).toBe("signed_unknown");
    }
  });

  it("a key the user had confirmed stays when it is revoked, also after unconfirmKey", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey);
    book.addKey(CALL, keyBody(pair, CALL, T0 + 1, true));
    book.unconfirmKey(CALL);
    for (let i = 0; i < 2 * MAX_KEYS_PER_CALL; i++) book.addKey(CALL, keyBody(makeKeyPair()));
    expect(book.knownKeys(CALL).map((k) => toHex(k.publicKey))).toContain(toHex(pair.publicKey));
  });

  it("the key on the user's screen can be confirmed even when junk pushed it out meanwhile", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const shown = book.knownKeys(CALL)[0];
    for (let i = 0; i < MAX_KEYS_PER_CALL; i++) book.addKey(CALL, keyBody(makeKeyPair()));
    expect(() => {
      book.confirmKey(CALL, pair.publicKey);
    }).toThrow("unknown key");
    book.confirmKey(CALL, shown);
    expect(toHex(book.confirmedKey(CALL) as Uint8Array)).toBe(toHex(pair.publicKey));
    expect(() => {
      book.confirmKey(CALL, { ...shown, created: shown.created + 1, publicKey: makeKeyPair().publicKey });
    }).toThrow();
  });
});

describe("four keys that were confirmed and revoked", () => {
  it("leave room for the next key of the callsign, but only when nothing else can go", () => {
    const { book, pair } = setup();
    for (let i = 0; i < MAX_KEYS_PER_CALL; i++) {
      const k = makeKeyPair();
      book.addKey(CALL, keyBody(k));
      book.confirmKey(CALL, k.publicKey);
      book.addKey(CALL, keyBody(k, CALL, T0 + 1, true));
    }
    const current = toHex(book.confirmedKey(CALL) as Uint8Array);
    expect(book.addKey(CALL, keyBody(pair))).toBe(true);
    expect(toHex(book.confirmedKey(CALL) as Uint8Array)).toBe(current);
    book.confirmKey(CALL, pair.publicKey);
    expect(toHex(book.confirmedKey(CALL) as Uint8Array)).toBe(toHex(pair.publicKey));
  });
});

describe("revocation", () => {
  it("is part of what knownKeys returns, so a reloaded book knows it too", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const revocation = keyBody(pair, CALL, T0 + 1, true);
    book.addKey(CALL, revocation);
    book.addKey(CALL, keyBody(pair)); // an old copy heard again does not undo it
    const [k] = book.knownKeys(CALL);
    expect(k.flags & 1).toBe(1);
    expect(toHex(k.signature)).toBe(toHex(revocation.slice(-64)));
  });
});

describe("takeDroppedKeys", () => {
  it("does not name a key that is back in the book", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    for (let i = 0; i < MAX_KEYS_PER_CALL; i++) book.addKey(CALL, keyBody(makeKeyPair()));
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey);
    expect(book.takeDroppedKeys().map((d) => toHex(d.publicKey))).not.toContain(toHex(pair.publicKey));
  });

  it("is bounded when nobody fetches it", () => {
    const { book } = setup();
    for (let i = 0; i < MAX_KEYS + MAX_KEYS_PER_CALL + 20; i++) book.addKey(CALL, keyBody(makeKeyPair()));
    expect(book.takeDroppedKeys().length).toBeLessThanOrEqual(MAX_KEYS);
  });
});

describe("which proofs go first", () => {
  it("a proof that names a held message outlives junk that names none", () => {
    const { book, pair } = setup();
    const hash = addMsg(book, 5000, "hi");
    book.addProof(CALL, proofFor(pair, 5000, "hi"));
    for (let i = 0; i < 20; i++) book.addProof(CALL, proofFor(makeKeyPair(), 9000 + i * 4096, "junk"));
    for (let i = 0; i < 2 * MAX_PROOFS; i++) book.addProof(`J${i}`, proofFor(makeKeyPair(), 9000, "junk", T0, `J${i}`));
    book.addKey(CALL, keyBody(pair));
    expect(book.state(CALL, 5000, hash).state).toBe("signed_unknown");
  });

  it("recorded old proofs of the confirmed key do not push out a fresh one", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey);
    const hash = addMsg(book, 5000, "hi");
    book.addProof(CALL, proofFor(pair, 5000, "hi"));
    for (let i = 2; i < MAX_PROOFS + 7; i++) {
      addMsg(book, 4096 * i, "old"); // the text was sent again as well, so the proof names a held message
      book.addProof(CALL, proofFor(pair, 4096 * i, "old", T0 - 86400));
    }
    expect(book.state(CALL, 5000, hash).state).toBe("confirmed");
  });

  it("proofs of a revoked key do not push out another station's", () => {
    const { book, pair } = setup();
    const bad = makeKeyPair();
    book.addKey("BAD-1", keyBody(bad, "BAD-1"));
    book.confirmKey("BAD-1", bad.publicKey);
    book.addKey("BAD-1", keyBody(bad, "BAD-1", T0 + 1, true));
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey);
    const hash = addMsg(book, 5000, "hi");
    book.addProof(CALL, proofFor(pair, 5000, "hi"));
    for (let i = 0; i < MAX_PROOFS + 5; i++) {
      addMsg(book, 4096 * i, "x", "BAD-1");
      book.addProof("BAD-1", buildProofBody(bad, "BAD-1", T0, [{ msgId: 4096 * i, hash: hashOf(4096 * i, "x", "BAD-1") }]));
    }
    expect(book.state(CALL, 5000, hash).state).toBe("confirmed");
  });
});

describe("a clock that is set while the app runs", () => {
  it("does not wipe the book: the time of arrival follows the steady clock", () => {
    let utc = T0;
    let steady = 1000;
    const pair = makeKeyPair();
    const book = new ProofBook(() => utc, () => steady);
    book.addKey(CALL, keyBody(pair));
    const hash = addMsg(book, 5000, "hi");
    book.addProof(CALL, proofFor(pair, 5000, "hi"));
    utc += 7200;
    expect(book.state(CALL, 5000, hash)).toMatchObject({ state: "signed_unknown", old: false });
    utc -= 14400;
    steady += WINDOW_SECONDS + 1;
    expect(book.state(CALL, 5000, hash).state).toBe("not_signed");
    expect(keyNumber(pair.publicKey)).toHaveLength(4);
  });
});
