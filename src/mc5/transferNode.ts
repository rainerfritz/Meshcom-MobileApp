// A node as the firmware behaves, a lossy link and a World that runs app, link and node in one-second steps.
// Not part of the app. Time is a number the test moves; there are no timers.
import { buildQuery } from "./link";
import type { NodeFrame, TransferEffect } from "./types";
import { hex, offerFrame, opOf, rig, sha256, stateFrame, xidOf } from "./transferFake";

/** Delivers frames with a repeating pattern of loss, duplicates and reversed order. Never random. */
export class Chaos {
  down = false;
  n = 0;
  constructor(readonly dropEvery = 0, readonly dupEvery = 0, readonly reverse = false) {}
  pass<T>(frames: T[]): T[] {
    if (this.down) return [];
    const out: T[] = [];
    for (const f of frames) {
      this.n += 1;
      if (this.dropEvery > 0 && this.n % this.dropEvery === 0) continue;
      out.push(f);
      if (this.dupEvery > 0 && this.n % this.dupEvery === 0) out.push(f);
    }
    return this.reverse ? out.reverse() : out;
  }
}

const rd = (f: Uint8Array, pos: number, n: number): number => {
  let v = 0;
  for (let i = n - 1; i >= 0; i -= 1) v = v * 256 + f[pos + i];
  return v;
};

interface TxRun {
  xid: number; size: number; bl: number; total: number; blocks: Map<number, Uint8Array>; asked: Set<number>; idle: number;
  digest: string; readyAt: number; ready: boolean; asks: number;
}
interface RxRun { xid: number; data: Uint8Array; bl: number; total: number; acked: Set<number>; sentAt: Map<number, number>; haveSeen: boolean; order: number[] }

export const NODE_NUMBER_MEMORY = 600; // seconds a started number stays used (ERROR 10)
export const NODE_ASKS = 8; // a block asked for and not delivered: asked this many times, 3 s apart, then the node cancels

/**
 * A node as the firmware behaves (mc5_app.cpp, mc5_xfer_tx.cpp, mc5_xfer_rx.cpp):
 * - TX_START gets no answer. After `startDelay` seconds (the receiver replied) TX_STATE accepted and the first TX_NEED come.
 * - TX_START while an outgoing transfer runs, also with the same number: ERROR 2. A number started less than 10 minutes ago
 *   and not running: ERROR 10. An older one is accepted anew.
 * - A block asked for and not delivered is asked again every 3 s, 8 asks in all, then the node cancels (TX_STATE failed, 6).
 * - RX_DONE is ignored silently while the node misses an RX_ACK; the node gives that block again.
 * - ERROR and STATE leave the node before TX_STATE and RX_STATE, so they can overtake a final state.
 * - reboot() forgets everything including the used numbers, and the node is in listen mode 4 afterwards.
 */
export class FakeNode {
  out: NodeFrame[] = [];
  step = 0;
  bl = 50;
  mode: 4 | 5 = 5;
  busySteps = 0; // another app's transfer (foreignXid) runs while > 0: ERROR 2 to TX_START (counts down once per tick)
  foreignXid = 777;
  startDelay = 45; // seconds from an accepted TX_START to the first TX_NEED
  tx: TxRun | null = null;
  used = new Map<number, number>(); // number -> step of its TX_START
  got: Uint8Array | null = null; // the object the node has received from the app
  rx: RxRun | null = null;
  rxResult: number | null = null; // RX_DONE result seen
  queries = 0;
  txStarts = 0;
  cancels: number[] = []; // numbers the app cancelled (direction 0)

  receive(f: Uint8Array): void {
    const op = opOf(f);
    if (op === buildQuery()[2]) {
      this.queries += 1;
      this.hello();
      return;
    }
    if (this.mode !== 5) return this.err(op, xidOf(f), 9);
    if (op === 0x03) this.onTxStart(f);
    else if (op === 0x04) this.onTxData(f);
    else if (op === 0x05) this.onCancel(f);
    else if (op === 0x0a) this.onHave(f);
    else if (op === 0x06) this.onAck(f);
    else if (op === 0x07) this.onDone(f);
  }

  /** ERROR and STATE come from a queue that is sent before TX_STATE and RX_STATE. */
  private fast(frame: NodeFrame): void {
    const i = this.out.findIndex((x) => x.op === "txState" || x.op === "rxState");
    if (i < 0) this.out.push(frame);
    else this.out.splice(i, 0, frame);
  }

  private err(op: number, ref: number, reason: number): void {
    this.fast({ op: "error", operation: op, ref, reason });
  }

  private onCancel(f: Uint8Array): void {
    const xid = xidOf(f);
    if (f[5] === 0) {
      this.cancels.push(xid);
      if (this.tx && this.tx.xid === xid) this.tx = null;
      else this.err(0x05, xid, 11);
    } else if (this.rx && this.rx.xid === xid) this.rx = null;
    else this.err(0x05, xid, 11);
  }

  private onTxStart(f: Uint8Array): void {
    this.txStarts += 1;
    const xid = xidOf(f);
    if (this.busySteps > 0 || this.tx) return this.err(0x03, xid, 2);
    const at = this.used.get(xid);
    if (at !== undefined && this.step - at < NODE_NUMBER_MEMORY) return this.err(0x03, xid, 10);
    this.used.set(xid, this.step);
    const size = rd(f, 7, 4);
    const digest = hex(f.slice(11, 19));
    this.tx = {
      xid, size, bl: this.bl, total: Math.ceil(size / this.bl), blocks: new Map(), asked: new Set(), idle: 0, digest,
      readyAt: this.step + this.startDelay, ready: false, asks: 0,
    };
  }

  private ask(): void {
    const t = this.tx;
    if (!t) return;
    t.idle = 0;
    t.asks += 1;
    t.asked.clear();
    const missing = Array.from({ length: t.total }, (_, i) => i).filter((i) => !t.blocks.has(i));
    const first = missing.slice(0, 3);
    for (const i of first) t.asked.add(i);
    if (first.length > 0) this.out.push({ op: "txNeed", xid: t.xid, index: first[0], count: first.length });
    const last = missing.length > 3 ? missing[missing.length - 1] : -1; // also a block from the far end
    if (last >= 0) {
      t.asked.add(last);
      this.out.push({ op: "txNeed", xid: t.xid, index: last, count: 1 });
    }
  }

  private onTxData(f: Uint8Array): void {
    const t = this.tx;
    const xid = xidOf(f);
    if (!t || t.xid !== xid) return this.err(0x04, xid, 11);
    const index = f[5];
    if (!t.asked.has(index) || t.blocks.has(index)) return this.err(0x04, xid, 10);
    t.asked.delete(index);
    t.asks = 0;
    t.idle = 0;
    t.blocks.set(index, f.slice(6));
    if (t.blocks.size === t.total) {
      const all = new Uint8Array(t.size);
      t.blocks.forEach((b, i) => all.set(b, i * t.bl));
      const ok = hex(sha256(all).slice(0, 8)) === t.digest;
      this.got = ok ? all : null;
      this.out.push({ op: "txState", xid, state: ok ? 3 : 6, reason: ok ? 0 : 5, done: t.total, total: t.total });
      this.tx = null;
    } else if (t.asked.size === 0) this.ask();
  }

  /** Reboot: everything the node knew is gone, also the used numbers. It listens in mode 4 again. */
  reboot(): void {
    this.tx = null;
    this.rx = null;
    this.used.clear();
    this.mode = 4;
  }

  /** What the node says when the app is back: STATE, and the open incoming object again. */
  hello(): void {
    const running = this.busySteps > 0 ? this.foreignXid : (this.tx?.xid ?? 0);
    this.fast(stateFrame({ listen: this.mode, txXid: running, rxXid: this.rx?.xid ?? 0, blockLength: this.bl }));
    const r = this.rx;
    if (r && this.mode === 5) this.out.push(offerFrame({ xid: r.xid, size: r.data.length, blockLength: r.bl, digest: sha256(r.data).slice(0, 8) }));
  }

  offer(xid: number, data: Uint8Array, order?: (n: number) => number[]): void {
    const total = Math.ceil(data.length / this.bl);
    const idx = Array.from({ length: total }, (_, i) => i);
    this.rx = { xid, data, bl: this.bl, total, acked: new Set(), sentAt: new Map(), haveSeen: false, order: order ? order(total) : idx };
    this.rxResult = null;
    this.hello();
  }

  private onHave(f: Uint8Array): void {
    const r = this.rx;
    if (!r || xidOf(f) !== r.xid) return this.err(0x0a, xidOf(f), 11);
    r.acked = new Set(Array.from({ length: r.total }, (_, i) => i).filter((i) => (f[5 + (i >> 3)] >> (7 - (i & 7))) & 1));
    r.haveSeen = true;
    r.sentAt.clear();
  }

  private onAck(f: Uint8Array): void {
    if (!this.rx || xidOf(f) !== this.rx.xid) return this.err(0x06, xidOf(f), 11);
    this.rx.acked.add(f[5]);
  }

  private onDone(f: Uint8Array): void {
    const r = this.rx;
    if (!r || xidOf(f) !== r.xid) return this.err(0x07, xidOf(f), 11);
    if (r.acked.size < r.total) return; // an RX_ACK is missing: ignored silently, the block comes again
    this.rxResult = f[5];
    this.out.push({ op: "rxState", xid: r.xid, state: f[5] === 0 ? 3 : 6, reason: f[5] === 0 ? 0 : 5, done: r.total, total: r.total });
    this.rx = null;
  }

  /** One second of node time: the receiver replies, repeat asks that got no answer, push the next blocks of an incoming object. */
  tick(): void {
    this.step += 1;
    if (this.busySteps > 0) this.busySteps -= 1;
    const t = this.tx;
    if (t && !t.ready && this.step >= t.readyAt) {
      t.ready = true;
      this.out.push({ op: "txState", xid: t.xid, state: 1, reason: 0, done: 0, total: t.total });
      this.ask();
    } else if (t?.ready) {
      t.idle += 1;
      if (t.idle >= 3) {
        if (t.asks >= NODE_ASKS) {
          this.out.push({ op: "txState", xid: t.xid, state: 6, reason: 6, done: t.blocks.size, total: t.total });
          this.tx = null;
        } else this.ask();
      }
    }
    const r = this.rx;
    if (r?.haveSeen !== true) return;
    let window = 0;
    for (const i of r.order) {
      if (r.acked.has(i) || window >= 3) continue;
      const at = r.sentAt.get(i);
      if (at !== undefined && this.step - at < 4) {
        window += 1;
        continue;
      }
      r.sentAt.set(i, this.step);
      window += 1;
      this.out.push({ op: "rxData", xid: r.xid, index: i, data: r.data.slice(i * r.bl, (i + 1) * r.bl) });
    }
  }
}

/** App, lossy link and fake node together. One step is one second: node and app frames cross, then tick(). */
export class World {
  r = rig();
  node = new FakeNode();
  toApp = new Chaos();
  toNode = new Chaos();
  pending: Uint8Array[] = [];
  shown: string[] = [];
  stored: TransferEffect[] = [];

  async apply(effects: TransferEffect[]): Promise<void> {
    for (const e of effects) {
      if (e.type === "send") this.pending.push(e.frame);
      else if (e.type === "stored") this.stored.push(e);
      else this.shown.push(`${e.progress.direction}:${e.progress.state}/${e.progress.reason}`);
    }
  }

  async step(): Promise<void> {
    this.r.clock.t += 1000;
    for (const f of this.toNode.pass(this.pending.splice(0))) this.node.receive(f);
    this.node.tick();
    for (const f of this.toApp.pass(this.node.out.splice(0))) await this.apply(await this.r.tr.onFrame(f));
    await this.apply(await this.r.tr.tick());
  }

  async run(until: () => boolean, max = 3000): Promise<number> {
    for (let i = 0; i < max; i += 1) {
      if (until()) return i;
      await this.step();
    }
    throw new Error(`no end after ${max} steps: ${this.shown.slice(-6).join(" ")}`);
  }

  /** The link is down for some seconds. Frames in flight are lost. */
  async drop(seconds: number): Promise<void> {
    this.r.tr.linkLost();
    this.toApp.down = this.toNode.down = true;
    this.pending.length = 0;
    this.node.out.length = 0;
    for (let i = 0; i < seconds; i += 1) await this.step();
    this.toApp.down = this.toNode.down = false;
    this.node.hello();
  }
}
