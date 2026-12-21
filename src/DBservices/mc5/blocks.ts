// BlockStore on SQLite (rules: header of src/mc5/transferIn.ts). Key: sender, number, digest.
// - open() is one transaction: a late or repeated call never leaves a half-open object. It removes nothing: an offer
//   is only a claim. It refuses what could never fit and what would take more than half the total for parts.
// - put() is an upsert of one row: durable when it resolves, harmless when repeated.
// - finish() checks size and the first 8 bytes of SHA-256, then moves the blocks into an object in one transaction,
//   and makes room there (oldest objects first, so the total holds). An interrupted finish rolls back; the blocks stay
//   and the next finish does it again.
// - A finished key answers the full map and the same id every time. A deleted incoming object leaves a tombstone for
//   24 hours (objectRows.deleteObject): the key still answers the full map and the old id, but nothing comes back.
// - drop() removes parts, their blocks and the tombstone of the key. A finished object is data of the user and stays
//   (so for a finished key an offer with another shape is still refused after drop(): open() answers null).
import { sha256 } from "@noble/hashes/sha2.js";
import { cleanName } from "../../mc5/transferIn";
import type { BlockStore, ObjectKey, ObjectMeta } from "../../mc5/types";
import { b64ToBytes, bytesToB64 } from "./b64";
import type { Mc5Core } from "./core";
import { DAY_MS, intOf, strOf } from "./driver";
import type { Mc5Driver, Mc5Tx } from "./driver";
import {
  blockTotal, dropEmptyParts, expire, fullMap, keyOk, keyParams, makeRoom, MAP_BYTES, mayOpen, metaOk, removePart,
} from "./objectRows";

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

interface Shape { kind: number; size: number; blockLength: number }

const sameShape = (s: Shape, m: ObjectMeta): boolean =>
  s.kind === m.kind && s.size === m.size && s.blockLength === m.blockLength;

async function shapeOf(tx: Mc5Tx, sql: string, key: ObjectKey): Promise<(Shape & { id: number }) | null> {
  const r = (await tx.query(sql, keyParams(key)))[0];
  if (!r) return null;
  const kind = intOf(r.kind);
  const size = intOf(r.size);
  const blockLength = intOf(r.block_length);
  const id = intOf(r.id);
  if (kind === null || size === null || blockLength === null) return null;
  return { kind, size, blockLength, id: id ?? 0 };
}

const OBJECT_SQL = "SELECT id, kind, size, block_length FROM objects WHERE peer = ? AND xid = ? AND digest = ?";
const TOMB_SQL = "SELECT object_id AS id, kind, size, block_length FROM tombstones WHERE sender = ? AND xid = ? AND digest = ?";
const PART_SQL = "SELECT 0 AS id, kind, size, block_length FROM parts WHERE sender = ? AND xid = ? AND digest = ?";

export class Mc5Blocks implements BlockStore {
  constructor(private readonly core: Mc5Core) {}

  open(key: ObjectKey, meta: ObjectMeta): Promise<Uint8Array | null> {
    if (!keyOk(key) || !metaOk(meta)) return Promise.resolve(null);
    const total = blockTotal(meta.size, meta.blockLength);
    return this.core.serial((d) => d.transaction(async (tx) => {
      const now = this.core.now();
      await expire(tx, now, this.core.limits);
      const done = await shapeOf(tx, OBJECT_SQL, key);
      if (done) return sameShape(done, meta) ? fullMap(total) : null;
      const tomb = await shapeOf(tx, TOMB_SQL, key);
      if (tomb) {
        if (sameShape(tomb, meta)) return fullMap(total);
        await tx.run("DELETE FROM tombstones WHERE sender = ? AND xid = ? AND digest = ?", keyParams(key));
      }
      const part = await shapeOf(tx, PART_SQL, key);
      if (part) {
        if (!sameShape(part, meta)) return null;
        await tx.run("UPDATE parts SET touched = ? WHERE sender = ? AND xid = ? AND digest = ?", [now, ...keyParams(key)]);
        return await this.map(tx, key, total);
      }
      if (!(await this.admit(tx, key, meta, now))) return null;
      await tx.run(
        "INSERT INTO parts (sender, xid, digest, kind, format, size, block_length, name, created, touched) "
        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [...keyParams(key), meta.kind, meta.format, meta.size, meta.blockLength, cleanName(String(meta.name)), now, now]);
      return new Uint8Array(MAP_BYTES);
    }));
  }

  // limits per sender and day (counted from the ledger: cancel and offer again does not help; the same key and size
  // is a resume and counts once), then what could never fit and the share of all parts (objectRows.mayOpen). Nothing is
  // removed here: an offer is only a claim. Old objects go in finish(). Own sent objects count to the total only.
  private async admit(tx: Mc5Tx, key: ObjectKey, meta: ObjectMeta, now: number): Promise<boolean> {
    const lim = this.core.limits;
    const seen = await tx.query(
      "SELECT 1 AS n FROM ledger WHERE sender = ? AND xid = ? AND digest = ? AND size = ? AND at > ?",
      [...keyParams(key), meta.size, now - DAY_MS]);
    if (seen.length === 0 && (await this.dayFull(tx, key.sender, meta.size, now))) return false;
    if (!(await mayOpen(tx, meta.size, lim))) return false;
    // an offer without a block costs a forger nothing: it counts for nobody, only the newest of a sender stay
    await dropEmptyParts(tx, key.sender, lim.perSenderObjects - 1, now);
    return true;
  }

  private async dayFull(tx: Mc5Tx, sender: string, size: number, now: number): Promise<boolean> {
    const mine = (await tx.query(
      "SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM ledger WHERE sender = ? AND at > ?", [sender, now - DAY_MS]))[0];
    const lim = this.core.limits;
    return (intOf(mine?.n) ?? 0) >= lim.perSenderObjects || (intOf(mine?.bytes) ?? 0) + size > lim.perSenderBytes;
  }

  private async map(tx: Mc5Tx, key: ObjectKey, total: number): Promise<Uint8Array> {
    const out = new Uint8Array(MAP_BYTES);
    const rows = await tx.query("SELECT idx FROM part_blocks WHERE sender = ? AND xid = ? AND digest = ?", keyParams(key));
    for (const r of rows) {
      const i = intOf(r.idx);
      if (i !== null && i >= 0 && i < total) out[i >> 3] |= 0x80 >> (i & 7);
    }
    return out;
  }

  put(key: ObjectKey, index: number, data: Uint8Array): Promise<void> {
    if (!keyOk(key)) return Promise.reject(new Error("bad key"));
    return this.core.serial((d) => d.transaction(async (tx) => {
      const part = await shapeOf(tx, PART_SQL, key);
      if (!part) {
        // a finished or deleted key: the blocks are in the object already, a late repeat is not an error
        if ((await shapeOf(tx, OBJECT_SQL, key)) || (await shapeOf(tx, TOMB_SQL, key))) return;
        throw new Error("no open part");
      }
      const total = blockTotal(part.size, part.blockLength);
      if (!Number.isSafeInteger(index) || index < 0 || index >= total) throw new Error("block index outside the object");
      if (data.length !== Math.min(part.blockLength, part.size - index * part.blockLength)) {
        throw new Error("block has the wrong length");
      }
      const now = this.core.now();
      const counted = await tx.query("SELECT 1 AS n FROM ledger WHERE sender = ? AND xid = ? AND digest = ? AND size = ?", [...keyParams(key), part.size]);
      if (counted.length === 0) { // the first block: now it counts. Many offers may have been opened before any of them did
        if (await this.dayFull(tx, key.sender, part.size, now)) throw new Error("daily limit of the sender");
        await tx.run("INSERT INTO ledger (sender, xid, digest, size, at) VALUES (?, ?, ?, ?, ?)", [...keyParams(key), part.size, now]);
      }
      await tx.run("INSERT OR REPLACE INTO part_blocks (sender, xid, digest, idx, data) VALUES (?, ?, ?, ?, ?)",
        [...keyParams(key), index, bytesToB64(data)]);
      await tx.run("UPDATE parts SET touched = ? WHERE sender = ? AND xid = ? AND digest = ?",
        [now, ...keyParams(key)]);
    }));
  }

  finish(key: ObjectKey): Promise<number | null> {
    if (!keyOk(key)) return Promise.resolve(null);
    return this.core.serial(async (d) => {
      const done = await shapeOf(d, OBJECT_SQL, key);
      if (done) return done.id;
      const tomb = await shapeOf(d, TOMB_SQL, key);
      if (tomb) return tomb.id;
      const part = (await d.query(
        "SELECT kind, format, size, block_length, name FROM parts WHERE sender = ? AND xid = ? AND digest = ?",
        keyParams(key)))[0];
      if (!part) return null;
      const size = intOf(part.size);
      const bl = intOf(part.block_length);
      const kind = intOf(part.kind);
      const format = intOf(part.format);
      if (size === null || bl === null || kind === null || format === null) return null;
      const total = blockTotal(size, bl);
      const rows = await d.query(
        "SELECT idx, data FROM part_blocks WHERE sender = ? AND xid = ? AND digest = ? ORDER BY idx", keyParams(key));
      if (rows.length !== total) throw new Error("blocks missing");
      const bytes = new Uint8Array(size);
      for (let i = 0; i < total; i += 1) {
        const block = b64ToBytes(strOf(rows[i].data) ?? "");
        if (intOf(rows[i].idx) !== i || block === null || block.length !== Math.min(bl, size - i * bl)) {
          return await this.discard(d, key); // a damaged row: the object cannot be trusted
        }
        bytes.set(block, i * bl);
      }
      if (hex(sha256(bytes).subarray(0, 8)) !== key.digestHex) return await this.discard(d, key);
      return await d.transaction(async (tx) => {
        // the blocks of this part become the object: take them out of the count, then make room (oldest first) and
        // store, all or nothing. No room (only waiting sent objects and other parts are left): throws, the part stays.
        await removePart(tx, key);
        if (!(await makeRoom(tx, size, this.core.now(), this.core.limits))) throw new Error("no room for the object");
        await tx.run(
          "INSERT INTO objects (direction, peer, own_call, kind, format, name, size, block_length, at, seen, xid, digest, "
          + "state, reason, data) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'done', 0, ?)",
          [key.sender, this.core.ownCall(), kind, format, strOf(part.name) ?? "", size, bl, this.core.now(),
            key.xid, key.digestHex, bytesToB64(bytes)]);
        const id = intOf((await tx.query(OBJECT_SQL, keyParams(key)))[0]?.id);
        if (id === null) throw new Error("object not stored");
        return id;
      });
    });
  }

  private async discard(d: Mc5Driver, key: ObjectKey): Promise<null> {
    await d.transaction((tx) => removePart(tx, key));
    return null;
  }

  drop(key: ObjectKey): Promise<void> {
    if (!keyOk(key)) return Promise.resolve();
    return this.core.serial((d) => d.transaction(async (tx) => {
      await removePart(tx, key);
      await tx.run("DELETE FROM tombstones WHERE sender = ? AND xid = ? AND digest = ?", keyParams(key));
    }));
  }
}
