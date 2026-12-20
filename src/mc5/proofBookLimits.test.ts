// Replay slots, messages with one id, and what goes when the book is full.
import { describe, expect, it } from "vitest";
import { MAX_MESSAGES, MAX_PROOFS, MAX_UNCONFIRMED_PER_CALL, ProofBook } from "./proofBook";
import { buildProofBody, makeKeyPair } from "./proof";
import { CALL, T0, addMsg, hashOf, keyBody, proofFor, setup } from "./proofBookKit";
import type { KeyPair } from "./types";

/** A proof of key `pair` for message number `i` (text "m"), signed as `call`. */
function proofOf(pair: KeyPair, call: string, i: number): Uint8Array {
  return buildProofBody(pair, call, T0, [{ msgId: i << 12, hash: hashOf(i << 12, "m", call) }]);
}

describe("replay slot", () => {
  it("a body variant of a genuine signature does not block the genuine proof (key unknown)", () => {
    const { book, pair } = setup();
    const hash = addMsg(book, 5000, "hi");
    const genuine = proofFor(pair, 5000, "hi");
    const variant = genuine.slice();
    variant[13] = (variant[13] as number) ^ 1; // one byte of the item hash, same signature
    expect(book.addProof(CALL, variant)).toBe(true);
    expect(book.addProof(CALL, genuine)).toBe(true);
    expect(book.addProof(CALL, genuine)).toBe(false); // a replay of the whole body is still one
    book.addKey(CALL, keyBody(pair));
    expect(book.state(CALL, 5000, hash).state).toBe("signed_unknown");
  });

  it("many variants of one signature stay within the limits and push out nothing that matters", () => {
    const { book, pair } = setup();
    const genuine = proofFor(pair, 5000, "hi");
    const variants: Uint8Array[] = [];
    for (let i = 0; i < 300; i++) {
      const v = genuine.slice();
      v[9] = i & 0xff;
      v[10] = i >> 8; // the id bytes: ids with bits 10 and 11 set would be refused, keep clear of them
      v[11] = 0x10;
      variants.push(v);
    }
    for (const v of variants) book.addProof(CALL, v);
    expect(book.addProof(CALL, genuine)).toBe(true);
    // only the newest 10 of the call are held: an old variant is accepted again, a new one is a replay
    expect(book.addProof(CALL, variants[299] as Uint8Array)).toBe(false);
    expect(book.addProof(CALL, variants[0] as Uint8Array)).toBe(true);
    // spread over many callsigns the book still holds 100 proofs at most
    const wide = new ProofBook(() => T0);
    for (let i = 0; i < 3 * MAX_PROOFS; i++) wide.addProof(`J${i}`, variants[i] as Uint8Array);
    expect(wide.addProof("J0", variants[0] as Uint8Array)).toBe(true); // gone long ago
    expect(wide.addProof(`J${3 * MAX_PROOFS - 1}`, variants[3 * MAX_PROOFS - 1] as Uint8Array)).toBe(false); // still held
  });
});

describe("messages with one masked id", () => {
  it("a spoofed text is never shown as confirmed and cannot turn the genuine one into not signed", () => {
    for (const spoofFirst of [true, false]) {
      const { book, pair } = setup();
      book.addKey(CALL, keyBody(pair));
      book.confirmKey(CALL, pair.publicKey);
      let genuine: Uint8Array;
      let spoof: Uint8Array;
      if (spoofFirst) {
        spoof = addMsg(book, 6000, "send money");
        genuine = addMsg(book, 6000, "hello");
      } else {
        genuine = addMsg(book, 6000, "hello");
        spoof = addMsg(book, 6000, "send money");
      }
      book.addProof(CALL, proofFor(pair, 6000, "hello"));
      expect(book.state(CALL, 6000, genuine).state).toBe("confirmed");
      expect(book.state(CALL, 6000, spoof).state).toBe("not_signed");
      addMsg(book, 6000 | 0x0400, "send more money"); // a later spoof (id differs in a masked bit only)
      expect(book.state(CALL, 6000, genuine).state).toBe("confirmed");
    }
  });

  it("a text that was never added is not signed, whatever the proofs say about its id", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const added = addMsg(book, 6000, "hello");
    book.addProof(CALL, proofFor(pair, 6000, "hello"));
    book.addProof(CALL, proofFor(pair, 6000, "other"));
    expect(book.state(CALL, 6000, added).state).toBe("signed_unknown");
    expect(book.state(CALL, 6000, hashOf(6000, "other")).state).toBe("not_signed");
  });

  it("a proof marks only messages whose hash it contains, even with the same hash under another call", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const a = addMsg(book, 7, "a");
    const b = addMsg(book, 8, "b");
    book.addProof(CALL, proofFor(pair, 8, "b"));
    expect(book.state(CALL, 7, a).state).toBe("not_signed");
    expect(book.state(CALL, 8, b).state).toBe("signed_unknown");
    expect(book.state(CALL, 8, a).state).toBe("not_signed"); // never added
    expect(book.state("DK5EN-2", 8, b).state).toBe("not_signed");
  });

  it("keeps 500 messages, the oldest goes first, and adding one again moves it to the end", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    const sign = (i: number): void => void book.addProof(CALL, proofOf(pair, CALL, i));
    const add = (i: number): Uint8Array => addMsg(book, i << 12, "m");
    const first = add(0);
    const second = add(1);
    sign(0);
    sign(1);
    for (let i = 2; i < MAX_MESSAGES; i++) add(i);
    expect(book.state(CALL, 0, first).state).toBe("signed_unknown"); // 500 are held
    add(0); // again: now the newest
    add(MAX_MESSAGES); // one over the limit: the oldest is message 1
    expect(book.state(CALL, 0, first).state).toBe("signed_unknown");
    expect(book.state(CALL, 1 << 12, second).state).toBe("not_signed");
  });
});


describe("what goes first when proofs are in the way", () => {
  it("holds 10 proofs of a callsign without a confirmed key, the newest", () => {
    const { book } = setup();
    const attacker = makeKeyPair();
    for (let i = 0; i < MAX_UNCONFIRMED_PER_CALL + 1; i++) book.addProof(CALL, proofOf(attacker, CALL, i));
    expect(book.addProof(CALL, proofOf(attacker, CALL, 0))).toBe(true); // number 0 was pushed out, it is new again
    expect(book.addProof(CALL, proofOf(attacker, CALL, MAX_UNCONFIRMED_PER_CALL))).toBe(false); // newest: still held
  });

  it("holds 100 proofs in all", () => {
    const book = new ProofBook(() => T0);
    const pairs: KeyPair[] = [];
    for (let i = 0; i <= MAX_PROOFS; i++) {
      const pair = makeKeyPair();
      pairs.push(pair);
      book.addKey(`C${i}`, keyBody(pair, `C${i}`));
    }
    const hashes = pairs.map((_, i) => addMsg(book, i << 12, "m", `C${i}`));
    pairs.forEach((p, i) => expect(book.addProof(`C${i}`, proofOf(p, `C${i}`, i))).toBe(true));
    expect(book.state("C0", 0, hashes[0] as Uint8Array).state).toBe("not_signed"); // the 101st pushed it out
    for (const i of [1, 50, MAX_PROOFS]) expect(book.state(`C${i}`, i << 12, hashes[i] as Uint8Array).state).toBe("signed_unknown");
  });

  it("100 junk proofs from invented callsigns do not push out a confirmed one", () => {
    const { book, pair } = setup();
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey);
    const hash = addMsg(book, 5000, "hi");
    book.addProof(CALL, proofFor(pair, 5000, "hi"));
    const junk = makeKeyPair();
    for (let i = 0; i < 2 * MAX_PROOFS; i++) book.addProof(`JUNK-${i}`, proofOf(junk, `JUNK-${i}`, i));
    expect(book.state(CALL, 5000, hash).state).toBe("confirmed");
  });

  it("junk with invented keys goes before a known key's unconfirmed proof, which goes before a confirmed one", () => {
    const book = new ProofBook(() => T0);
    const known = makeKeyPair();
    const confirmed = makeKeyPair();
    book.addKey("KNOWN-1", keyBody(known, "KNOWN-1"));
    book.addKey("SURE-1", keyBody(confirmed, "SURE-1"));
    book.confirmKey("SURE-1", confirmed.publicKey);
    const hKnown = addMsg(book, 1 << 12, "m", "KNOWN-1");
    const hSure = addMsg(book, 2 << 12, "m", "SURE-1");
    book.addProof("SURE-1", proofOf(confirmed, "SURE-1", 2));
    book.addProof("KNOWN-1", proofOf(known, "KNOWN-1", 1));
    const junk = makeKeyPair();
    for (let i = 0; i < MAX_PROOFS - 2; i++) book.addProof(`JUNK-${i}`, proofOf(junk, `JUNK-${i}`, i));
    // book is full; one more junk proof pushes out junk, not the two old ones
    book.addProof("JUNK-X", proofOf(junk, "JUNK-X", 9));
    expect(book.state("SURE-1", 2 << 12, hSure).state).toBe("confirmed");
    expect(book.state("KNOWN-1", 1 << 12, hKnown).state).toBe("signed_unknown");
  });

  it("proofs of a self made key for a victim's callsign count against the limit of 10", () => {
    const { book, pair } = setup();
    const fake = makeKeyPair();
    book.addKey(CALL, keyBody(pair));
    book.confirmKey(CALL, pair.publicKey);
    book.addKey(CALL, keyBody(fake, CALL, T0 + 1));
    const genuine = addMsg(book, 5000, "hi");
    book.addProof(CALL, proofFor(pair, 5000, "hi"));
    const hashes: Uint8Array[] = [];
    for (let i = 1; i <= 30; i++) {
      hashes.push(addMsg(book, i << 12, "m"));
      book.addProof(CALL, proofOf(fake, CALL, i));
    }
    const warned = hashes.filter((h, i) => book.state(CALL, (i + 1) << 12, h).state === "wrong_key").length;
    expect(warned).toBe(MAX_UNCONFIRMED_PER_CALL);
    expect(book.state(CALL, 5000, genuine).state).toBe("confirmed");
  });

  it("a held proof that fails once its key arrives is dropped and frees its room", () => {
    const { book, pair } = setup();
    const hashes: Uint8Array[] = [];
    const early = 5;
    for (let i = 0; i < early; i++) {
      hashes.push(addMsg(book, i << 12, "m"));
      book.addProof(CALL, proofOf(pair, CALL, i)); // genuine, held unverified
    }
    const forged = buildProofBody(pair, "DK5EN-9", T0, [{ msgId: 0, hash: new Uint8Array(8) }]); // signed for another call
    for (let i = 0; i < early; i++) {
      const copy = forged.slice();
      copy[10] = i + 1;
      expect(book.addProof(CALL, copy)).toBe(true); // unknown key: nothing to check against
    }
    book.addKey(CALL, keyBody(pair)); // the forged ones fail now and go
    for (let i = early; i < 2 * early; i++) {
      hashes.push(addMsg(book, i << 12, "m"));
      book.addProof(CALL, proofOf(pair, CALL, i));
    }
    // 10 genuine proofs fit the limit exactly: had the forged ones stayed, the oldest genuine would be gone
    hashes.forEach((h, i) => expect(book.state(CALL, i << 12, h).state, `proof ${i}`).toBe("signed_unknown"));
  });
});


describe("exports", () => {
  it("has the documented limits", () => {
    expect([MAX_PROOFS, MAX_MESSAGES, MAX_UNCONFIRMED_PER_CALL]).toEqual([100, 500, 10]);
  });
});
