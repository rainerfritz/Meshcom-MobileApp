// Ties a signature mark to the row of the chat it belongs to. Message ids repeat and can be forged, so a mark is found by
// sender, id and what the row shows. This is NOT the message hash of the contract: that one covers a whole text with all
// parts and is only made from the raw frame (rawText.ts); this one is the same for the raw text and for the stored row.
import { sha256 } from "@noble/hashes/sha2.js";
import { maskId, toHex } from "./proof";

// Taken off in the stored row of an own personal message, left in others. Exactly what the signature leaves out (3 digits): a
// text with any other ending is another text.
const PN_ENDING = /\{[0-9]{3}$/;
const enc = new TextEncoder();

/** `dest`: destination of the frame ("OE1XYZ-1,*" names a route) or toCall of the row ("" is everybody). */
export function rowHash(dest: string, text: string): string {
  const last = dest.slice(dest.lastIndexOf(",") + 1).toUpperCase();
  return toHex(sha256(enc.encode(`${last === "*" ? "" : last}\u0000${text.replace(PN_ENDING, "")}`)).slice(0, 8));
}

export const markKey = (call: string, msgId: number, hashHex: string): string => `${call.toUpperCase()}|${maskId(msgId)}|${hashHex}`;
