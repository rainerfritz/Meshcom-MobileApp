// Helpers of the Mc5Db tests: a clock, deterministic data, keys and meta of objects, blocks of an object.
import { sha256 } from "@noble/hashes/sha2.js";
import { Mc5Db } from "../Mc5Db";
import type { Mc5DbOptions } from "../Mc5Db";
import { Kind } from "../../mc5/types";
import type { ObjectKey, ObjectMeta } from "../../mc5/types";
import { sqliteTestDriver } from "./sqliteTestDriver";
import type { TestDriver } from "./sqliteTestDriver";

export const T0 = 1_800_000_000_000;

export interface Clock { t: number; now: () => number }

export function clock(t = T0): Clock {
  const c: Clock = { t, now: () => c.t };
  return c;
}

export function bytes(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i += 1) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

export const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export interface Obj { key: ObjectKey; meta: ObjectMeta; data: Uint8Array }

export function obj(size: number, opts: { sender?: string; xid?: number; seed?: number; bl?: number; kind?: Kind; name?: string } = {}): Obj {
  const data = bytes(size, opts.seed ?? size);
  return {
    key: { sender: opts.sender ?? "DK5EN-1", xid: opts.xid ?? 7, digestHex: hex(sha256(data).subarray(0, 8)) },
    meta: { kind: opts.kind ?? Kind.image, format: 1, size, blockLength: opts.bl ?? 100, name: opts.name ?? "pic.jpg" },
    data,
  };
}

export const blockOf = (o: Obj, i: number): Uint8Array => o.data.subarray(i * o.meta.blockLength, (i + 1) * o.meta.blockLength);
export const blocksOf = (o: Obj): number => Math.ceil(o.meta.size / o.meta.blockLength);

/** open() and put() of every block (those in `only`, when given); returns the map of open(). */
/** The offer and its first block: only now it counts for the limits. */
export async function begin(db: Mc5Db, o: ReturnType<typeof obj>): Promise<Uint8Array | null> {
  const map = await db.blocks.open(o.key, o.meta);
  if (map !== null) await db.blocks.put(o.key, 0, blockOf(o, 0));
  return map;
}

export async function feed(db: Mc5Db, o: Obj, only?: number[]): Promise<Uint8Array | null> {
  const map = await db.blocks.open(o.key, o.meta);
  if (map === null) return null;
  for (let i = 0; i < blocksOf(o); i += 1) if (!only || only.includes(i)) await db.blocks.put(o.key, i, blockOf(o, i));
  return map;
}

export interface Rig { db: Mc5Db; drv: TestDriver; clk: Clock }

export function rig(options: Mc5DbOptions = {}, drv: TestDriver = sqliteTestDriver(), clk: Clock = clock()): Rig {
  return { db: new Mc5Db(drv, clk.now, options), drv, clk };
}

export const bit = (map: Uint8Array, i: number): number => (map[i >> 3] >> (7 - (i & 7))) & 1;
