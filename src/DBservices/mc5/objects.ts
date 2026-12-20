// Finished objects of both directions: what came in (made by Mc5Blocks.finish) and what this app sent. The data is a
// base64 TEXT column that list() never selects. Retention: 30 days and 50 MB in all, oldest first; parts of a
// running transfer and sent objects that are still waiting are not touched by the size rule.
import { cleanName } from "../../mc5/transferIn";
import { Kind } from "../../mc5/types";
import type { Direction, StoredObject } from "../../mc5/types";
import { b64ToBytes, bytesToB64 } from "./b64";
import type { Mc5Core } from "./core";
import { intOf, strOf } from "./driver";
import type { SqlRow } from "./driver";
import { deleteObject, expire, makeRoom, senderOk } from "./objectRows";

export type SentState = "waiting" | "done" | "refused" | "failed" | "cancelled";
const SENT_STATES: readonly string[] = ["waiting", "done", "refused", "failed", "cancelled"];
export const LIST_MAX = 1000;
export const SENT_MAX_BYTES = 100_000;

/** A StoredObject plus the state of its transfer (incoming objects are always "done"). */
export interface ObjectInfo extends StoredObject { state: SentState; reason: number }

export interface SentInput {
  peer: string; ownCall: string; kind: Kind; format: number; name: string; data: Uint8Array;
  state?: SentState; reason?: number; at?: number;
}

const COLUMNS = "id, direction, peer, own_call, kind, format, name, size, at, seen, state, reason";

function toInfo(r: SqlRow): ObjectInfo | null {
  const id = intOf(r.id);
  const direction = intOf(r.direction);
  const kind = intOf(r.kind);
  const format = intOf(r.format);
  const size = intOf(r.size);
  const at = intOf(r.at);
  const seen = intOf(r.seen);
  const reason = intOf(r.reason);
  const peer = strOf(r.peer);
  const ownCall = strOf(r.own_call);
  const name = strOf(r.name);
  const state = strOf(r.state);
  if (id === null || (direction !== 0 && direction !== 1) || kind === null || ![Kind.image, Kind.voice, Kind.file].includes(kind as Kind)
    || format === null || size === null || at === null || seen === null || reason === null || peer === null
    || ownCall === null || name === null || state === null || !SENT_STATES.includes(state)) return null;
  return {
    id, direction: direction as Direction, peer, ownCall, kind: kind as Kind, format, name, size, at, seen: seen === 1,
    state: state as SentState, reason,
  };
}

export class Mc5Objects {
  constructor(private readonly core: Mc5Core) {}

  /** An own sent object. Counts to the total, is never refused; its room is made by removing the oldest. */
  addSent(input: SentInput): Promise<number> {
    const { data } = input;
    if (!senderOk(input.peer) || data.length < 1 || data.length > SENT_MAX_BYTES
      || ![Kind.image, Kind.voice, Kind.file].includes(input.kind) || !Number.isSafeInteger(input.format)) {
      return Promise.reject(new Error("bad object"));
    }
    const state = input.state ?? "waiting";
    if (!SENT_STATES.includes(state)) return Promise.reject(new Error("bad state"));
    const text = bytesToB64(data);
    return this.core.serial((d) => d.transaction(async (tx) => {
      const now = input.at ?? this.core.now();
      await makeRoom(tx, data.length, now, this.core.limits); // best effort: what was sent is shown anyway
      await tx.run(
        "INSERT INTO objects (direction, peer, own_call, kind, format, name, size, block_length, at, seen, xid, digest, "
        + "state, reason, data) VALUES (0, ?, ?, ?, ?, ?, ?, 0, ?, 1, NULL, '', ?, ?, ?)",
        [input.peer, String(input.ownCall).slice(0, 64), input.kind, input.format, cleanName(String(input.name)), data.length,
          now, state, input.reason ?? 0, text]);
      const id = intOf((await tx.query("SELECT last_insert_rowid() AS id"))[0]?.id);
      if (id === null) throw new Error("object not stored");
      return id;
    }));
  }

  setSentState(id: number, state: SentState, reason: number): Promise<boolean> {
    if (!SENT_STATES.includes(state) || !Number.isSafeInteger(reason)) return Promise.resolve(false);
    return this.core.serial(async (d) => {
      await d.run("UPDATE objects SET state = ?, reason = ? WHERE id = ? AND direction = 0", [state, reason, id]);
      const r = await d.query("SELECT state FROM objects WHERE id = ? AND direction = 0", [id]);
      return r.length === 1;
    });
  }

  /** Without data, oldest first, the last 1000 at most. A row that cannot be read is left out. peer: one chat only. */
  list(peer?: string, ownCall?: string): Promise<ObjectInfo[]> {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (peer !== undefined) {
      where.push("peer = ?");
      args.push(peer);
    }
    if (ownCall !== undefined) {
      where.push("(own_call = ? OR own_call = '')"); // an object that came in before the own call was known
      args.push(ownCall);
    }
    const sql = `SELECT ${COLUMNS} FROM objects ${where.length ? "WHERE " + where.join(" AND ") : ""} `
      + `ORDER BY at DESC, id DESC LIMIT ${LIST_MAX}`;
    return this.core.serial(async (d) => {
      const out: ObjectInfo[] = [];
      for (const r of await d.query(sql, args)) {
        const info = toInfo(r);
        if (info) out.push(info);
      }
      return out.reverse();
    });
  }

  /** The bytes, or null when the object is gone or its row is damaged (size or base64 wrong). */
  data(id: number): Promise<Uint8Array | null> {
    return this.core.serial(async (d) => {
      const r = (await d.query("SELECT size, data FROM objects WHERE id = ?", [id]))[0];
      if (!r) return null;
      const bytes = b64ToBytes(strOf(r.data) ?? "");
      return bytes !== null && bytes.length === intOf(r.size) ? bytes : null;
    });
  }

  /** Everything that came in up to this id is read (the app has one list for all peers). Returns how many were unseen. */
  markSeen(upToId: number): Promise<number> {
    return this.core.serial(async (d) => {
      const n = intOf((await d.query("SELECT COUNT(*) AS n FROM objects WHERE direction = 1 AND seen = 0 AND id <= ?", [upToId]))[0]?.n);
      if (n) await d.run("UPDATE objects SET seen = 1 WHERE direction = 1 AND seen = 0 AND id <= ?", [upToId]);
      return n ?? 0;
    });
  }

  /** At app start: no transfer of the last run goes on, so what is still "waiting" has failed. */
  closeInterrupted(reason: number): Promise<void> {
    return this.core.serial((d) => d.run("UPDATE objects SET state = 'failed', reason = ? WHERE direction = 0 AND state = 'waiting'", [reason]));
  }

  unseenCounts(): Promise<Map<string, number>> {
    return this.core.serial(async (d) => {
      const out = new Map<string, number>();
      for (const r of await d.query("SELECT peer, COUNT(*) AS n FROM objects WHERE direction = 1 AND seen = 0 GROUP BY peer")) {
        const peer = strOf(r.peer);
        const n = intOf(r.n);
        if (peer !== null && n !== null) out.set(peer, n);
      }
      return out;
    });
  }

  remove(id: number): Promise<boolean> {
    return this.core.serial((d) => d.transaction((tx) => deleteObject(tx, id, this.core.now())));
  }

  /** 30 days, then 50 MB in all (oldest first), parts without progress. Returns the number of objects removed. */
  housekeeping(): Promise<number> {
    return this.core.serial((d) => d.transaction(async (tx) => {
      const now = this.core.now();
      const lim = this.core.limits;
      await expire(tx, now, lim);
      let removed = 0;
      for (const r of await tx.query("SELECT id FROM objects WHERE at <= ?", [now - lim.keepObjectsMs])) {
        if (await deleteObject(tx, intOf(r.id) ?? -1, now)) removed += 1;
      }
      const before = intOf((await tx.query("SELECT COUNT(*) AS n FROM objects"))[0]?.n) ?? 0;
      await makeRoom(tx, 0, now, lim);
      const after = intOf((await tx.query("SELECT COUNT(*) AS n FROM objects"))[0]?.n) ?? 0;
      return removed + (before - after);
    }));
  }
}
