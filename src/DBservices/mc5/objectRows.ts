// Rules on the rows of parts, objects, tombstones and the ledger that more than one module needs. All functions run
// inside Mc5Core.serial() and take the connection they are given, so callers can put them in one transaction.
import type { ObjectKey, ObjectMeta } from "../../mc5/types";
import { Kind } from "../../mc5/types";
import { DAY_MS, intOf } from "./driver";
import type { Mc5Tx } from "./driver";
import type { Mc5Limits } from "./core";

export const MAP_BYTES = 32;
export const MAX_BLOCK_LENGTH = 180;
export const MAX_BLOCKS = 255;
export const MAX_SENDER_CHARS = 64;
const DIGEST_RE = /^[0-9a-f]{16}$/;
const CONTROL_RE = /[\p{Cc}\p{Cs}]/u;
const KINDS: readonly number[] = [Kind.image, Kind.voice, Kind.file];

export const blockTotal = (size: number, blockLength: number): number => Math.ceil(size / blockLength);

/** A callsign from the radio is data: not empty, not long, no control character. */
export function senderOk(s: unknown): s is string {
  return typeof s === "string" && s.length > 0 && s.length <= MAX_SENDER_CHARS && !CONTROL_RE.test(s);
}

export function keyOk(key: ObjectKey): boolean {
  return senderOk(key.sender) && Number.isSafeInteger(key.xid) && key.xid >= 0 && key.xid <= 0xffffffff
    && typeof key.digestHex === "string" && DIGEST_RE.test(key.digestHex);
}

export function metaOk(meta: ObjectMeta): boolean {
  return KINDS.includes(meta.kind) && Number.isSafeInteger(meta.format) && meta.format >= 0 && meta.format <= 255
    && Number.isSafeInteger(meta.size) && meta.size >= 1 && Number.isSafeInteger(meta.blockLength)
    && meta.blockLength >= 1 && meta.blockLength <= MAX_BLOCK_LENGTH
    && blockTotal(meta.size, meta.blockLength) <= MAX_BLOCKS;
}

export const keyParams = (k: ObjectKey): [string, number, string] => [k.sender, k.xid, k.digestHex];

export function fullMap(total: number): Uint8Array {
  const out = new Uint8Array(MAP_BYTES);
  for (let i = 0; i < total; i += 1) out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

/** Objects of both directions plus the bytes of the blocks parts really hold (not the announced size: an offer alone is no use). */
export async function usedBytes(tx: Mc5Tx): Promise<number> {
  const o = await tx.query("SELECT COALESCE(SUM(size), 0) AS n FROM objects");
  // the blocks are canonical base64: 3 bytes per 4 characters, less the padding
  const p = await tx.query(
    "SELECT COALESCE(SUM(LENGTH(data) / 4 * 3 - CASE WHEN data LIKE '%==' THEN 2 WHEN data LIKE '%=' THEN 1 ELSE 0 END), 0) AS n "
    + "FROM part_blocks");
  return (intOf(o[0]?.n) ?? 0) + (intOf(p[0]?.n) ?? 0);
}

const HAS_BLOCK = "EXISTS (SELECT 1 FROM part_blocks b WHERE b.sender = parts.sender AND b.xid = parts.xid AND b.digest = parts.digest)";
const EMPTY_KEEP_MS = 30 * 60_000;

/** Parts that never got a block: of `sender` only the newest `keep` stay, of everybody only those of the last half hour. */
export async function dropEmptyParts(tx: Mc5Tx, sender: string, keep: number, now: number): Promise<void> {
  await tx.run(`DELETE FROM parts WHERE touched <= ? AND NOT ${HAS_BLOCK}`, [now - EMPTY_KEEP_MS]);
  await tx.run(`DELETE FROM parts WHERE sender = ? AND NOT ${HAS_BLOCK} AND rowid NOT IN `
    + `(SELECT rowid FROM parts WHERE sender = ? AND NOT ${HAS_BLOCK} ORDER BY touched DESC, rowid DESC LIMIT ?)`, [sender, sender, keep]);
}

/**
 * open() of a new part: removes nothing, refuses only what cannot be made to fit later. Sent objects that still wait
 * never go, so the offer must fit next to them. All parts together may announce half of the total at most: that, the
 * per-sender day limits (ledger) and the 24 hours without progress are what keep half-filled parts from filling the
 * phone. The room itself is made in finish() (makeRoom), where the bytes are real.
 */
export async function mayOpen(tx: Mc5Tx, size: number, limits: Mc5Limits): Promise<boolean> {
  const w = await tx.query("SELECT COALESCE(SUM(size), 0) AS n FROM objects WHERE direction = 0 AND state = 'waiting'");
  if (size > limits.totalBytes - (intOf(w[0]?.n) ?? 0)) return false;
  const p = await tx.query(`SELECT COALESCE(SUM(size), 0) AS n FROM parts WHERE ${HAS_BLOCK}`);
  return (intOf(p[0]?.n) ?? 0) + size <= Math.floor(limits.totalBytes / 2);
}

/** Removes an object. An incoming one leaves a tombstone: the same key offered again within 24 hours is not taken again. */
export async function deleteObject(tx: Mc5Tx, id: number, now: number): Promise<boolean> {
  const rows = await tx.query(
    "SELECT direction, peer, xid, digest, kind, size, block_length FROM objects WHERE id = ?", [id]);
  const r = rows[0];
  if (!r) return false;
  if (r.direction === 1) {
    await tx.run(
      "INSERT OR REPLACE INTO tombstones (sender, xid, digest, object_id, kind, size, block_length, at) "
      + "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [r.peer, r.xid, r.digest, id, r.kind, r.size, r.block_length, now]);
  }
  await tx.run("DELETE FROM objects WHERE id = ?", [id]);
  return true;
}

export async function removePart(tx: Mc5Tx, key: ObjectKey): Promise<void> {
  await tx.run("DELETE FROM part_blocks WHERE sender = ? AND xid = ? AND digest = ?", keyParams(key));
  await tx.run("DELETE FROM parts WHERE sender = ? AND xid = ? AND digest = ?", keyParams(key));
}

/** Parts without progress, old tombstones and old admissions. */
export async function expire(tx: Mc5Tx, now: number, limits: Mc5Limits): Promise<void> {
  const cut = now - limits.keepPartsMs;
  await tx.run("DELETE FROM part_blocks WHERE EXISTS (SELECT 1 FROM parts p WHERE p.sender = part_blocks.sender "
    + "AND p.xid = part_blocks.xid AND p.digest = part_blocks.digest AND p.touched <= ?)", [cut]);
  await tx.run("DELETE FROM parts WHERE touched <= ?", [cut]);
  await tx.run("DELETE FROM tombstones WHERE at <= ?", [now - limits.keepTombstonesMs]);
  await tx.run("DELETE FROM ledger WHERE at <= ?", [now - DAY_MS]);
}

/**
 * Makes room for `need` bytes within the total, oldest object first. Objects of a transfer that is still running
 * (sent, state waiting) and all parts stay (their stored bytes count). false: it cannot be done, and nothing was removed.
 */
export async function makeRoom(tx: Mc5Tx, need: number, now: number, limits: Mc5Limits): Promise<boolean> {
  let free = limits.totalBytes - (await usedBytes(tx));
  if (free >= need) return true;
  const rows = await tx.query(
    "SELECT id, size FROM objects WHERE NOT (direction = 0 AND state = 'waiting') ORDER BY at, id");
  const take: number[] = [];
  for (const r of rows) {
    if (free >= need) break;
    take.push(intOf(r.id) ?? -1);
    free += intOf(r.size) ?? 0;
  }
  if (free < need) return false;
  for (const id of take) await deleteObject(tx, id, now);
  return true;
}
