// Key bodies heard from other stations: callsign, the 101 bytes as base64, time heard, confirmed. The private key is
// not here and never will be (SecretStore). At most 4 bodies per callsign and 500 in all as in ProofBook; a new body
// pushes out the oldest one that is not confirmed, and is refused when there is none. One confirmed body per callsign.
import { KEY_BODY_BYTES } from "../../mc5/proof";
import { MAX_KEYS, MAX_KEYS_PER_CALL } from "../../mc5/proofBook";
import { b64ToBytes, bytesToB64 } from "./b64";
import type { Mc5Core } from "./core";
import { intOf, strOf } from "./driver";
import type { Mc5Tx } from "./driver";
import { CALL_MAX_CHARS } from "./marks";

export interface HeardKey { call: string; body: Uint8Array; heardAt: number; confirmed: boolean }

const callOk = (c: unknown): c is string => typeof c === "string" && c.length >= 1 && c.length <= CALL_MAX_CHARS;

// the base64 text of a body, or the error (callers hand it back as a rejected promise)
function bodyText(body: Uint8Array): string | Error {
  if (!(body instanceof Uint8Array) || body.length !== KEY_BODY_BYTES) return new Error("key body must have 101 bytes");
  return bytesToB64(body);
}

async function pushOut(tx: Mc5Tx, where: string, args: string[]): Promise<boolean> {
  const r = (await tx.query(`SELECT call, body FROM heard_keys WHERE confirmed = 0 ${where} ORDER BY heard, rowid LIMIT 1`, args))[0];
  if (!r) return false;
  await tx.run("DELETE FROM heard_keys WHERE call = ? AND body = ?", [strOf(r.call) ?? "", strOf(r.body) ?? ""]);
  return true;
}

export class Mc5Keys {
  constructor(private readonly core: Mc5Core) {}

  /** true: kept (a body heard again only gets a new time and keeps its flag). false: refused, there is no room. */
  put(call: string, body: Uint8Array, heardAt: number): Promise<boolean> {
    if (!callOk(call) || !Number.isSafeInteger(heardAt)) return Promise.reject(new Error("bad key row"));
    const text = bodyText(body);
    if (text instanceof Error) return Promise.reject(text);
    return this.core.serial((d) => d.transaction(async (tx) => {
      const have = await tx.query("SELECT 1 AS n FROM heard_keys WHERE call = ? AND body = ?", [call, text]);
      if (have.length === 1) {
        await tx.run("UPDATE heard_keys SET heard = ? WHERE call = ? AND body = ?", [heardAt, call, text]);
        return true;
      }
      const mine = intOf((await tx.query("SELECT COUNT(*) AS n FROM heard_keys WHERE call = ?", [call]))[0]?.n) ?? 0;
      if (mine >= MAX_KEYS_PER_CALL && !(await pushOut(tx, "AND call = ?", [call]))) return false;
      const all = intOf((await tx.query("SELECT COUNT(*) AS n FROM heard_keys"))[0]?.n) ?? 0;
      if (all >= MAX_KEYS && !(await pushOut(tx, "", []))) return false;
      await tx.run("INSERT INTO heard_keys (call, body, heard, confirmed) VALUES (?, ?, ?, 0)", [call, text, heardAt]);
      return true;
    }));
  }

  remove(call: string, body: Uint8Array): Promise<boolean> {
    const text = bodyText(body);
    if (text instanceof Error) return Promise.reject(text);
    return this.core.serial(async (d) => {
      const had = (await d.query("SELECT 1 AS n FROM heard_keys WHERE call = ? AND body = ?", [call, text])).length === 1;
      if (had) await d.run("DELETE FROM heard_keys WHERE call = ? AND body = ?", [call, text]);
      return had;
    });
  }

  /** Confirming one body clears the flag of the others of that callsign. false: no such row. */
  setConfirmed(call: string, body: Uint8Array, confirmed: boolean): Promise<boolean> {
    const text = bodyText(body);
    if (text instanceof Error) return Promise.reject(text);
    return this.core.serial((d) => d.transaction(async (tx) => {
      if ((await tx.query("SELECT 1 AS n FROM heard_keys WHERE call = ? AND body = ?", [call, text])).length !== 1) return false;
      if (confirmed) await tx.run("UPDATE heard_keys SET confirmed = 0 WHERE call = ?", [call]);
      await tx.run("UPDATE heard_keys SET confirmed = ? WHERE call = ? AND body = ?", [confirmed ? 1 : 0, call, text]);
      return true;
    }));
  }

  /** Oldest heard first. A row with a damaged body is left out. */
  list(call?: string): Promise<HeardKey[]> {
    return this.core.serial(async (d) => {
      const rows = call === undefined
        ? await d.query("SELECT call, body, heard, confirmed FROM heard_keys ORDER BY heard, rowid LIMIT 1000")
        : await d.query("SELECT call, body, heard, confirmed FROM heard_keys WHERE call = ? ORDER BY heard, rowid LIMIT 1000", [call]);
      const out: HeardKey[] = [];
      for (const r of rows) {
        const body = b64ToBytes(strOf(r.body) ?? "");
        const c = strOf(r.call);
        const heardAt = intOf(r.heard);
        if (c !== null && body !== null && body.length === KEY_BODY_BYTES && heardAt !== null) {
          out.push({ call: c, body, heardAt, confirmed: r.confirmed === 1 });
        }
      }
      return out;
    });
  }
}
