// Signature marks by callsign, masked message id and message hash (ids repeat, hashes do not).
// Rule for an existing mark, as the ranking of ProofBook (src/mc5/proofBook.ts) and service_proofs.py:
// confirmed > wrong_key > signed_unknown > signed_unknown and old > not_signed. A new mark replaces the stored one when it is
// equal or better, or when it is wrong_key (a revocation or another confirmed key makes a confirmed mark wrong).
// `at` is returned as given (its unit is the caller's); retention counts from the time of storing.
// A worse mark never replaces a better one: a replay or a late "old" cannot take a confirmation away.
import { HASH_BYTES, KEY_NUMBER_BYTES, maskId } from "../../mc5/proof";
import type { ProofMark, ProofStateName } from "../../mc5/types";
import type { Mc5Core } from "./core";
import { intOf, strOf } from "./driver";
import type { SqlRow } from "./driver";

const STATES: readonly string[] = ["not_signed", "signed_unknown", "confirmed", "wrong_key"];
export const CALL_MAX_CHARS = 64;
export const LIST_IDS_MAX = 500;
const CHUNK = 200;
const HASH_RE = new RegExp(`^[0-9a-f]{${HASH_BYTES * 2}}$`);
const NUMBER_RE = new RegExp(`^([0-9a-f]{${KEY_NUMBER_BYTES * 2}})?$`);

export function markRank(state: ProofStateName, old: boolean): number {
  if (state === "confirmed") return 0;
  if (state === "wrong_key") return 1;
  if (state === "signed_unknown") return old ? 3 : 2;
  return 4;
}

function toMark(r: SqlRow): ProofMark | null {
  const call = strOf(r.call);
  const msgId = intOf(r.msg_id);
  const hashHex = strOf(r.hash);
  const state = strOf(r.state);
  const old = intOf(r.old);
  const keyNumberHex = strOf(r.key_number);
  const at = intOf(r.at);
  if (call === null || msgId === null || hashHex === null || !HASH_RE.test(hashHex) || state === null
    || !STATES.includes(state) || old === null || keyNumberHex === null || !NUMBER_RE.test(keyNumberHex) || at === null) return null;
  return { call, msgId, hashHex, state: state as ProofStateName, old: old === 1, keyNumberHex, at };
}

export class Mc5Marks {
  constructor(private readonly core: Mc5Core) {}

  /** true: the mark is stored now; false: a better one stays. Throws on a value that is no mark. */
  upsert(m: ProofMark): Promise<boolean> {
    if (typeof m.call !== "string" || m.call.length < 1 || m.call.length > CALL_MAX_CHARS || !HASH_RE.test(m.hashHex)
      || !STATES.includes(m.state) || !NUMBER_RE.test(m.keyNumberHex) || !Number.isSafeInteger(m.at)) {
      return Promise.reject(new Error("bad mark"));
    }
    let msgId: number;
    try {
      msgId = maskId(m.msgId);
    } catch (err) {
      return Promise.reject(err);
    }
    return this.core.serial((d) => d.transaction(async (tx) => {
      const have = (await tx.query("SELECT state, old FROM marks WHERE call = ? AND msg_id = ? AND hash = ?",
        [m.call, msgId, m.hashHex]))[0];
      const haveState = strOf(have?.state);
      if (have && haveState !== null && STATES.includes(haveState) && m.state !== "wrong_key"
        && markRank(m.state, m.old) > markRank(haveState as ProofStateName, have.old === 1)) return false;
      await tx.run("INSERT OR REPLACE INTO marks (call, msg_id, hash, state, old, key_number, at, stored) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [m.call, msgId, m.hashHex, m.state, m.old ? 1 : 0, m.keyNumberHex, m.at, this.core.now()]);
      return true;
    }));
  }

  /** The marks of `call` for these message ids (masked as stored). At most 500 ids; a broken row is left out. */
  list(call: string, msgIds: number[]): Promise<ProofMark[]> {
    const ids = Array.from(new Set(msgIds.slice(0, LIST_IDS_MAX).filter((n) => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff).map(maskId)));
    return this.core.serial(async (d) => {
      const out: ProofMark[] = [];
      for (let i = 0; i < ids.length; i += CHUNK) {
        const part = ids.slice(i, i + CHUNK);
        const rows = await d.query(
          `SELECT call, msg_id, hash, state, old, key_number, at FROM marks WHERE call = ? AND msg_id IN (${part.map(() => "?").join(",")})`,
          [call, ...part]);
        for (const r of rows) {
          const m = toMark(r);
          if (m) out.push(m);
        }
      }
      return out;
    });
  }

  /** "Clear Text Msgs". */
  removeAll(): Promise<void> {
    return this.core.serial((d) => d.run("DELETE FROM marks"));
  }

  prune(): Promise<void> {
    return this.core.serial((d) => d.run("DELETE FROM marks WHERE stored <= ?", [this.core.now() - this.core.limits.keepMarksMs]));
  }
}
