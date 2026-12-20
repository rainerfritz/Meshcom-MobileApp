// Shared fixtures of the ProofBook tests (not part of the app).
import { ProofBook } from "./proofBook";
import { buildKeyBody, buildProofBody, makeKeyPair, messageHash } from "./proof";
import type { KeyPair } from "./types";

export const CALL = "DK5EN-1";
export const T0 = 1_800_000_000;
export const DEST = "DK5EN-98";

export function setup(): { book: ProofBook; now: { t: number }; pair: KeyPair } {
  const now = { t: T0 };
  return { book: new ProofBook(() => now.t), now, pair: makeKeyPair() };
}

export function hashOf(id: number, text: string, call = CALL): Uint8Array {
  return messageHash(call, id, 1, DEST, text);
}

/** Add a message to the book and return its hash. */
export function addMsg(book: ProofBook, id: number, text: string, call = CALL): Uint8Array {
  const hash = hashOf(id, text, call);
  book.addMessage(call, id, hash);
  return hash;
}

export function proofFor(pair: KeyPair, id: number, text: string, utc = T0, call = CALL): Uint8Array {
  return buildProofBody(pair, call, utc, [{ msgId: id & 0xfffff3ff, hash: hashOf(id, text, call) }]);
}

export function keyBody(pair: KeyPair, call = CALL, created = T0, revoked = false): Uint8Array {
  return buildKeyBody(pair, call, created, revoked);
}
