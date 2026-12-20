// What a stored signature means now. The database keeps the evidence only: which public key signed this row, whether the proof
// was old when it came, and when the row was received. The verdict is worked out from the keys as they are at this moment, so
// a confirmation or a revocation counts for every old message too. Keys are compared by the full public key, never by the
// 32 bit key number. The rule is the one of ProofBook (contract: "EMCOM signature").
import { WINDOW_SECONDS } from "./proofBook";
import type { KeyInfo, ProofMark, ShownMark } from "./types";

const WINDOW_MS = WINDOW_SECONDS * 1000;

interface Trust { confirmed: string | null; revoked: Set<string> }
const NO_TRUST: Trust = { confirmed: null, revoked: new Set() };
const cache = new WeakMap<readonly KeyInfo[], Map<string, Trust>>(); // a list of keys is never changed, only replaced

function trustOf(known: readonly KeyInfo[], call: string): Trust {
  let all = cache.get(known);
  if (all === undefined) {
    all = new Map();
    for (const k of known) {
      const c = k.call.toUpperCase();
      const t = all.get(c) ?? { confirmed: null, revoked: new Set<string>() };
      if (k.revoked) t.revoked.add(k.keyHex);
      else if (k.confirmed) t.confirmed = k.keyHex; // a revoked one makes no other key a wrong one
      all.set(c, t);
    }
    cache.set(known, all);
  }
  return all.get(call.toUpperCase()) ?? NO_TRUST;
}

/** `rowAt`: time of the chat row in ms. A row that is much later than the signed one is a recording played again. */
export function judge(m: ProofMark, rowAt: number, known: readonly KeyInfo[]): ShownMark {
  const again = rowAt - m.at > WINDOW_MS;
  if (m.state === "not_signed") return { call: m.call, state: "not_signed", old: false };
  if (m.state === "signed_own") return again ? { call: m.call, state: "signed_unknown", old: true } : { call: m.call, state: "signed", old: false };
  const t = trustOf(known, m.call);
  if (t.revoked.has(m.keyHex) || (t.confirmed !== null && t.confirmed !== m.keyHex)) return { call: m.call, state: "wrong_key", old: false };
  if (m.old || again) return { call: m.call, state: "signed_unknown", old: true };
  return { call: m.call, state: t.confirmed === m.keyHex ? "confirmed" : "signed_unknown", old: false };
}

function rankOf(s: ShownMark): number {
  switch (s.state) {
    case "signed": return 0;
    case "confirmed": return 1;
    case "wrong_key": return 2;
    case "signed_unknown": return s.old ? 4 : 3;
    default: return 5;
  }
}

/** The best verdict of all signatures at one row: a proof of the confirmed key wins, whoever else signed the same words. */
export function judgeAll(marks: readonly ProofMark[], rowAt: number, known: readonly KeyInfo[]): ShownMark | null {
  let best: ShownMark | null = null;
  for (const m of marks) {
    const s = judge(m, rowAt, known);
    if (best === null || rankOf(s) < rankOf(best)) best = s;
  }
  return best;
}

/**
 * Whether `next` takes the place of `have`, the evidence of the same key at the same row: a fresh one for an old one, and the
 * same words with a fresh signature much later (the numbers of the node start again after 999), which moves the time on.
 */
export const replaces = (next: ProofMark, have: ProofMark): boolean => !next.old && (have.old || next.at - have.at > WINDOW_MS);
