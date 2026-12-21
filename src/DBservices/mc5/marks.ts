// The signature evidence of the chat rows, by callsign, masked message id, hash of the row (ids repeat, hashes do not) and key.
// What it means is worked out when it is shown (src/mc5/judge.ts); whether a new one takes the place of the stored one is
// decided there too. Retention counts from the time of storing.
import { replaces } from "../../mc5/judge";
import { HASH_BYTES, maskId } from "../../mc5/proof";
import type { ProofMark } from "../../mc5/types";
import type { Mc5Core } from "./core";
import { intOf, strOf } from "./driver";
import type { SqlRow } from "./driver";

const STATES: readonly string[] = ["signed", "signed_own", "not_signed"];
export const CALL_MAX_CHARS = 64;
export const LIST_IDS_MAX = 500;
export const RECENT_MAX = 1000;
const CHUNK = 200;
const COLS = "SELECT call, msg_id, hash, state, old, public_key, at FROM marks";
const HASH_RE = new RegExp(`^[0-9a-f]{${HASH_BYTES * 2}}$`);
const KEY_RE = /^([0-9a-f]{64})?$/;

function toMark(r: SqlRow): ProofMark | null {
  const call = strOf(r.call);
  const msgId = intOf(r.msg_id);
  const hashHex = strOf(r.hash);
  const state = strOf(r.state);
  const old = intOf(r.old);
  const keyHex = strOf(r.public_key);
  const at = intOf(r.at);
  if (call === null || msgId === null || hashHex === null || !HASH_RE.test(hashHex) || state === null
    || !STATES.includes(state) || old === null || keyHex === null || !KEY_RE.test(keyHex) || at === null) return null;
  return { call, msgId, hashHex, state: state as ProofMark["state"], old: old === 1, keyHex, at };
}

export class Mc5Marks {
  constructor(private readonly core: Mc5Core) {}

  /** true: the mark is stored now; false: the one of the same key that stands there stays. `force`: for the marks of this
   *  phone, whatever stands there. Throws on a value that is no mark. */
  upsert(m: ProofMark, force = false): Promise<boolean> {
    if (typeof m.call !== "string" || m.call.length < 1 || m.call.length > CALL_MAX_CHARS || !HASH_RE.test(m.hashHex)
      || !STATES.includes(m.state) || !KEY_RE.test(m.keyHex) || !Number.isSafeInteger(m.at)) {
      return Promise.reject(new Error("bad mark"));
    }
    let msgId: number;
    try {
      msgId = maskId(m.msgId);
    } catch (err) {
      return Promise.reject(err);
    }
    return this.core.serial((d) => d.transaction(async (tx) => {
      const row = (await tx.query(`${COLS} WHERE call = ? AND msg_id = ? AND hash = ? AND public_key = ?`,
        [m.call, msgId, m.hashHex, m.keyHex]))[0];
      const have = row === undefined ? null : toMark(row);
      if (!force && have !== null && !replaces(m, have)) return false;
      await tx.run("INSERT OR REPLACE INTO marks (call, msg_id, hash, state, old, public_key, at, stored) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [m.call, msgId, m.hashHex, m.state, m.old ? 1 : 0, m.keyHex, m.at, this.core.now()]);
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
          `${COLS} WHERE call = ? AND msg_id IN (${part.map(() => "?").join(",")})`,
          [call, ...part]);
        for (const r of rows) {
          const m = toMark(r);
          if (m) out.push(m);
        }
      }
      return out;
    });
  }

  /** The newest marks, of one callsign or of all. */
  recent(limit = RECENT_MAX, call?: string): Promise<ProofMark[]> {
    return this.core.serial(async (d) => {
      const rows = call === undefined
        ? await d.query(`${COLS} ORDER BY stored DESC, rowid DESC LIMIT ?`, [limit])
        : await d.query(`${COLS} WHERE call = ? ORDER BY stored DESC, rowid DESC LIMIT ?`, [call, limit]);
      return rows.map(toMark).filter((m): m is ProofMark => m !== null);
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
