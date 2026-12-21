// Keys in the book: number collisions, per-callsign and overall limits, what is never given up.
import { describe, expect, it } from "vitest";
import { MAX_KEYS, MAX_KEYS_PER_CALL, ProofBook } from "./proofBook";
import { ProofError, fromHex, keyNumber, keyPairFromSeed, makeKeyPair, toHex } from "./proof";
import { CALL, T0, addMsg, keyBody, proofFor, setup } from "./proofBookKit";

// Two keys with the same 32 bit key number (found by a birthday search); the number alone must not decide.
const SEED_GENUINE = "7f67e3c4142bc597a1035139bb6011937951bf1f9d3df03a853e77487b264892";
const SEED_CRAFTED = "74129322cc1dad39e9409e4f428af71c81d273d599b51cf5116f8d280fff76dc";
const genuine = keyPairFromSeed(fromHex(SEED_GENUINE));
const crafted = keyPairFromSeed(fromHex(SEED_CRAFTED));

describe("two keys with one key number", () => {
  it("the fixture really collides", () => {
    expect(toHex(keyNumber(genuine.publicKey))).toBe(toHex(keyNumber(crafted.publicKey)));
    expect(toHex(genuine.publicKey)).not.toBe(toHex(crafted.publicKey));
  });

  it("a crafted key heard first does not block the genuine one", () => {
    const { book } = setup();
    expect(book.addKey(CALL, keyBody(crafted))).toBe(true);
    expect(book.addKey(CALL, keyBody(genuine))).toBe(true);
    expect(book.knownKeys(CALL).map((k) => toHex(k.publicKey))).toEqual([toHex(crafted.publicKey), toHex(genuine.publicKey)]);
  });

  it("the proof is checked against every candidate and attributed to the key that signed it", () => {
    for (const craftedFirst of [true, false]) {
      const { book } = setup();
      for (const pair of craftedFirst ? [crafted, genuine] : [genuine, crafted]) book.addKey(CALL, keyBody(pair));
      const hash = addMsg(book, 5000, "hi");
      expect(book.addProof(CALL, proofFor(genuine, 5000, "hi"))).toBe(true);
      expect(book.state(CALL, 5000, hash)).toMatchObject({ state: "signed_unknown", publicKeyHex: toHex(genuine.publicKey) });
      book.confirmKey(CALL, genuine.publicKey);
      expect(book.state(CALL, 5000, hash)).toMatchObject({ state: "confirmed", publicKeyHex: toHex(genuine.publicKey) });
      expect(toHex(book.confirmedKey(CALL) as Uint8Array)).toBe(toHex(genuine.publicKey));
      // the crafted key may sign too, but it is not the confirmed one
      const hash2 = addMsg(book, 5001, "yo");
      book.addProof(CALL, proofFor(crafted, 5001, "yo"));
      expect(book.state(CALL, 5001, hash2)).toMatchObject({ state: "wrong_key", publicKeyHex: toHex(crafted.publicKey) });
    }
  });

  it("confirms by the full public key, not by the number", () => {
    const { book } = setup();
    book.addKey(CALL, keyBody(genuine));
    expect(() => book.confirmKey(CALL, crafted.publicKey)).toThrow(ProofError); // same number, not heard
    expect(() => book.confirmKey(CALL, keyNumber(genuine.publicKey))).toThrow(ProofError);
    expect(book.confirmedKey(CALL)).toBeNull();
  });
});

describe("key limits as in McApp", () => {
  const pairs = (n: number) => Array.from({ length: n }, () => makeKeyPair());

  it("exports 4 per callsign and 500 in all", () => {
    expect([MAX_KEYS_PER_CALL, MAX_KEYS]).toEqual([4, 500]);
  });

  it("makes room for a fifth key of a callsign by giving up the oldest, and says so", () => {
    const { book } = setup();
    const ks = pairs(6);
    for (const k of ks.slice(0, 4)) expect(book.addKey(CALL, keyBody(k))).toBe(true);
    expect(book.takeDroppedKeys()).toEqual([]);
    expect(book.addKey(CALL, keyBody(ks[4] as ReturnType<typeof makeKeyPair>))).toBe(true);
    const dropped = book.takeDroppedKeys();
    expect(dropped.map((d) => [d.call, toHex(d.publicKey)])).toEqual([[CALL, toHex((ks[0] as { publicKey: Uint8Array }).publicKey)]]);
    expect(book.takeDroppedKeys()).toEqual([]); // reported once
    expect(book.knownKeys(CALL)).toHaveLength(4);
    expect(book.addKey(CALL, keyBody(ks[5] as ReturnType<typeof makeKeyPair>))).toBe(true);
    expect(book.takeDroppedKeys().map((d) => toHex(d.publicKey))).toEqual([toHex((ks[1] as { publicKey: Uint8Array }).publicKey)]);
  });

  it("never gives up a key the user has confirmed, but a revoked one", () => {
    const { book } = setup();
    const [a, b, c, d, e, f, g] = pairs(7);
    for (const k of [a, b, c, d]) book.addKey(CALL, keyBody(k));
    const gone = (): string[] => book.takeDroppedKeys().map((x) => toHex(x.publicKey));
    book.confirmKey(CALL, a.publicKey);
    book.addKey(CALL, keyBody(b, CALL, T0 + 1, true));
    expect(book.addKey(CALL, keyBody(e))).toBe(true);
    expect(book.addKey(CALL, keyBody(f))).toBe(true);
    expect(gone()).toEqual([toHex(b.publicKey), toHex(c.publicKey)]);
    for (const k of [d, e, f]) book.confirmKey(CALL, k.publicKey);
    expect(book.addKey(CALL, keyBody(g))).toBe(false); // all four were confirmed at some time
    expect(gone()).toEqual([]);
    expect(book.knownKeys(CALL)).toHaveLength(4);
    expect(toHex(book.confirmedKey(CALL) as Uint8Array)).toBe(toHex(f.publicKey));
  });

  it("holds 500 keys in all and gives up the oldest one that may go", () => {
    const book = new ProofBook(() => T0);
    const first = makeKeyPair();
    book.addKey("C0", keyBody(first, "C0"));
    book.addKey("C0", keyBody(makeKeyPair(), "C0"));
    book.confirmKey("C0", first.publicKey); // the very first key is protected
    const second = book.knownKeys("C0")[1] as { publicKey: Uint8Array };
    let n = 2;
    for (let i = 1; n < MAX_KEYS; i++) {
      for (let j = 0; j < MAX_KEYS_PER_CALL && n < MAX_KEYS; j++, n++) book.addKey(`C${i}`, keyBody(makeKeyPair(), `C${i}`, T0, false));
    }
    expect(book.takeDroppedKeys()).toEqual([]);
    expect(book.addKey("NEW-1", keyBody(makeKeyPair(), "NEW-1"))).toBe(true);
    const dropped = book.takeDroppedKeys();
    expect(dropped).toHaveLength(1);
    expect(dropped[0]?.call).toBe("C0");
    expect(toHex(dropped[0]?.publicKey as Uint8Array)).toBe(toHex(second.publicKey)); // not the confirmed first key
    expect(toHex(book.confirmedKey("C0") as Uint8Array)).toBe(toHex(first.publicKey));
    expect(book.knownKeys("NEW-1")).toHaveLength(1);
  });

  it("refuses a new key when all 500 are protected", () => {
    const book = new ProofBook(() => T0);
    let n = 0;
    for (let i = 0; n < MAX_KEYS; i++) {
      for (let j = 0; j < MAX_KEYS_PER_CALL && n < MAX_KEYS; j++, n++) {
        const k = makeKeyPair();
        book.addKey(`C${i}`, keyBody(k, `C${i}`));
        book.confirmKey(`C${i}`, k.publicKey);
      }
    }
    expect(book.addKey("NEW-1", keyBody(makeKeyPair(), "NEW-1"))).toBe(false);
    expect(book.takeDroppedKeys()).toEqual([]);
    expect(book.knownKeys("NEW-1")).toEqual([]);
  });

  it("a key heard again is not a new key", () => {
    const { book } = setup();
    const ks = pairs(4);
    for (const k of ks) book.addKey(CALL, keyBody(k));
    expect(book.addKey(CALL, keyBody(ks[0] as ReturnType<typeof makeKeyPair>))).toBe(true);
    expect(book.takeDroppedKeys()).toEqual([]);
    expect(book.knownKeys(CALL)).toHaveLength(4);
  });

  it("hands out copies", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey);
    (book.knownKeys(CALL)[0] as { publicKey: Uint8Array }).publicKey.fill(0);
    (book.confirmedKey(CALL) as Uint8Array).fill(0);
    expect(toHex(book.confirmedKey(CALL) as Uint8Array)).toBe(toHex(pair.publicKey));
    expect(toHex((book.knownKeys(CALL)[0] as { publicKey: Uint8Array }).publicKey)).toBe(toHex(pair.publicKey));
  });
});
