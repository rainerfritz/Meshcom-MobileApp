// Test helpers for the transfer state machine: in-memory stores, frame makers, the rig with fake time.
// The fake node, the lossy link and the World are in transferNode.ts.
// Not part of the app. Time is a number the test moves; there are no timers.
import { createHash } from "node:crypto";
import { Transfers } from "./transfer";
import { Kind } from "./types";
import type { BlockStore, NodeFrame, ObjectKey, ObjectMeta, TransferEffect, XidStore } from "./types";

export const sha256 = (d: Uint8Array): Uint8Array => new Uint8Array(createHash("sha256").update(d).digest());
export const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const sample = (n: number, seed = 7): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed + (i >> 5)) & 0xff);
export const same = (a: Uint8Array | null | undefined, b: Uint8Array): boolean => !!a && a.length === b.length && a.every((v, i) => v === b[i]);

export class MemXids implements XidStore {
  rows: { xid: number; at: number }[] = [];
  gateRecent: Promise<void> | null = null; // recent() waits for it
  gateAdd: Promise<void> | null = null; // add() waits for it
  async recent(since: number): Promise<number[]> {
    if (this.gateRecent) await this.gateRecent;
    return this.rows.filter((r) => r.at >= since).map((r) => r.xid);
  }
  async add(xid: number, at: number): Promise<void> {
    if (this.gateAdd) await this.gateAdd;
    this.rows.push({ xid, at });
  }
}

/** A promise that settles when the test says so; never() never settles. */
export function gate(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((res) => { open = res; });
  return { promise, open };
}
export const never = (): Promise<void> => new Promise<void>(() => undefined);

const keyId = (k: ObjectKey): string => `${k.sender}|${k.xid}|${k.digestHex}`;

export class MemStore implements BlockStore {
  objects = new Map<string, { meta: ObjectMeta; blocks: Map<number, Uint8Array> }>();
  done: { id: number; data: Uint8Array; key: ObjectKey; meta: ObjectMeta }[] = [];
  refuse = false; // open() answers null
  failPuts = 0; // the next put() calls reject
  gate: Promise<void> | null = null; // put() waits for it
  openGate: Promise<void> | null = null; // open() waits for it
  finishGate: Promise<void> | null = null; // finish() waits for it
  dropGate: Promise<void> | null = null; // drop() waits for it
  openThrows = false;
  finishThrows = false;
  mapOverride: Uint8Array | null = null; // open() answers this instead of the real map
  log: string[] = [];
  puts = 0;

  async open(key: ObjectKey, meta: ObjectMeta): Promise<Uint8Array | null> {
    this.log.push(`open ${key.xid}`);
    if (this.openGate) await this.openGate;
    if (this.openThrows) throw new Error("storage broken");
    if (this.refuse) return null;
    const o = this.objects.get(keyId(key)) ?? { meta, blocks: new Map() };
    this.objects.set(keyId(key), o);
    if (this.mapOverride) return this.mapOverride;
    const map = new Uint8Array(32);
    for (const i of o.blocks.keys()) map[i >> 3] |= 0x80 >> (i & 7);
    return map;
  }
  async put(key: ObjectKey, index: number, data: Uint8Array): Promise<void> {
    this.log.push(`put-start ${index}`);
    if (this.gate) await this.gate;
    if (this.failPuts > 0) {
      this.failPuts -= 1;
      this.log.push(`put-fail ${index}`);
      throw new Error("disk full");
    }
    this.objects.get(keyId(key))?.blocks.set(index, data);
    this.puts += 1;
    this.log.push(`put-done ${index}`);
  }
  async finish(key: ObjectKey): Promise<number | null> {
    this.log.push(`finish ${key.xid}`);
    if (this.finishGate) await this.finishGate;
    if (this.finishThrows) throw new Error("storage broken");
    const o = this.objects.get(keyId(key));
    if (!o) return null;
    const total = Math.ceil(o.meta.size / o.meta.blockLength);
    const all = new Uint8Array(o.meta.size);
    for (let i = 0; i < total; i += 1) all.set(o.blocks.get(i) ?? new Uint8Array(0), i * o.meta.blockLength);
    if (hex(sha256(all).slice(0, 8)) !== key.digestHex) {
      this.objects.delete(keyId(key));
      return null;
    }
    this.done.push({ id: this.done.length + 1, data: all, key, meta: o.meta });
    return this.done.length;
  }
  async drop(key: ObjectKey): Promise<void> {
    this.log.push(`drop ${key.xid}`);
    if (this.dropGate) await this.dropGate;
    this.objects.delete(keyId(key));
  }
}

// ---- reading frames the app sends ----
export const opOf = (f: Uint8Array): number => f[2];
export const xidOf = (f: Uint8Array): number => f[3] | (f[4] << 8);
export const sends = (e: TransferEffect[]): Uint8Array[] => e.flatMap((x) => (x.type === "send" ? [x.frame] : []));
export const opsOf = (e: TransferEffect[]): number[] => sends(e).map(opOf);
export const states = (e: TransferEffect[]): string[] =>
  e.flatMap((x) => (x.type === "progress" ? [`${x.progress.state}/${x.progress.reason}`] : []));

// ---- node frames ----
export const stateFrame = (p: Partial<Extract<NodeFrame, { op: "state" }>> = {}): NodeFrame => ({
  op: "state", apiVersion: 1, listen: 5, features: 31, blockLength: 50, textMax: 200, imageLimit: 25000, voiceLimit: 9000,
  fileLimit: 25000, txXid: 0, rxXid: 0, call: "DK5EN-1", ...p,
});
export const offerFrame = (p: Partial<Extract<NodeFrame, { op: "rxOffer" }>> = {}): Extract<NodeFrame, { op: "rxOffer" }> => ({
  op: "rxOffer", xid: 77, sender: "DL1ABC", kind: Kind.file, format: 0, size: 120, blockLength: 50,
  digest: sha256(sample(120)).slice(0, 8), name: "a.bin", ...p,
});

// ---- the machine under test with fake time ----
export function rig(o: { random?: () => number; blocked?: Set<string>; xids?: MemXids } = {}) {
  const clock = { t: 1_000_000 };
  const store = new MemStore();
  const xids = o.xids ?? new MemXids();
  let n = 0;
  const random = o.random ?? ((): number => ((n += 7919) % 65535) / 65535);
  const blocked = o.blocked ?? new Set<string>();
  const tr = new Transfers({ store, xids, now: () => clock.t, sha256, random, isBlocked: (c) => blocked.has(c) });
  return { tr, store, xids, clock, blocked };
}


// ---- shared by the test files ----
export const err = (operation: number, ref: number, reason: number): NodeFrame => ({ op: "error", operation, ref, reason });
export const need = (xid: number, index: number, count: number): NodeFrame => ({ op: "txNeed", xid, index, count });
export const txState = (xid: number, state: number, reason = 0, done = 0, total = 3): NodeFrame =>
  ({ op: "txState", xid, state: state as 1, reason, done, total });
export const rxState = (xid: number, state: number, reason = 0): NodeFrame =>
  ({ op: "rxState", xid, state: state as 1, reason, done: 0, total: 3 });
export const rxData = (xid: number, index: number, bytes: Uint8Array): NodeFrame => ({ op: "rxData", xid, index, data: bytes });
export const seq = (values: number[]) => { let i = 0; return () => values[Math.min(i++, values.length - 1)]; };
export const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};
/** "pending" while the promise has not settled after a flush, else "ok" or the message of the error (the reason of a TransferError). */
export async function settle(p: Promise<unknown>): Promise<string> {
  let out = "pending";
  p.then(() => { out = "ok"; }, (e: unknown) => { out = e instanceof Error ? e.message.replace("transfer refused: ", "") : "error"; });
  await flush();
  return out;
}

type Ticking = { tr: { tick(): Promise<TransferEffect[]> }; clock: { t: number } };
/** n seconds of fake time, one tick() per second; all effects of the ticks. */
export async function secs(r: Ticking, n: number): Promise<TransferEffect[]> {
  const all: TransferEffect[] = [];
  for (let i = 0; i < n; i += 1) {
    r.clock.t += 1000;
    all.push(...(await r.tr.tick()));
  }
  return all;
}

export interface BeginOver { data?: Uint8Array; random?: () => number; xids?: MemXids }
/** An app that has seen STATE (block length 50) and started a 3-block file to DL1ABC. */
export async function beginOut(over: BeginOver = {}) {
  const r = rig({ random: over.random, xids: over.xids });
  await r.tr.onFrame(stateFrame({ blockLength: 50 }));
  const data = over.data ?? sample(120);
  const res = await r.tr.start({ dest: "DL1ABC", kind: Kind.file, format: 0, name: "a.bin", data });
  return { ...r, data, xid: res.xid, first: res.effects };
}
/** An app with an incoming offer of the 3-block object `sample(120)` from DL1ABC (number 77). */
export async function openIn(over: Parameters<typeof offerFrame>[0] = {}) {
  const r = rig();
  const e = await r.tr.onFrame(offerFrame(over));
  return { ...r, first: e, xid: over.xid ?? 77 };
}
export const obj = sample(120);
export const part = (i: number): Uint8Array => obj.slice(i * 50, (i + 1) * 50);
export const cancelDir = (e: TransferEffect[]): number[] => sends(e).filter((f) => opOf(f) === 0x05).map((f) => f[5]);
export const QUERY = 0x01;
export const TX_START = 0x03;
export const CANCEL = 0x05;
