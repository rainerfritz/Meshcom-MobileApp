// Test helpers of the session: frames of the node as bytes, a session with recording dependencies, the fake node of
// transferNode.ts wired to it. Not part of the app. Time is the fake time of vitest (Date and timers).
import { vi } from "vitest";
import { Mc5Session } from "./session";
import { SendQueue } from "./sessionQueue";
import type { Mc5Hooks, Mc5SessionDeps } from "./sessionTypes";
import { FakeNode } from "./transferNode";
import { MemStore, MemXids, sample, sha256 } from "./transferFake";
import { Kind } from "./types";
import type { NodeFrame, ObjectKey, ObjectMeta, TextEntry, TransferProgress, TransferStateName } from "./types";

const enc = new TextEncoder();
const le = (v: number, n: number): number[] => Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** (8 * i)) & 0xff);
const str = (s: string): number[] => { const b = enc.encode(s); return [b.length, ...b]; };

/** A frame of the node as the app reads it: 0x4D, length, operation, fields. */
export function nodeBytes(f: NodeFrame): Uint8Array {
  let op = 0;
  let body: number[] = [];
  switch (f.op) {
    case "state":
      op = 0x81;
      body = [f.apiVersion, f.listen, ...le(f.features, 4), f.blockLength, ...le(f.textMax, 2), ...le(f.imageLimit, 4),
        ...le(f.voiceLimit, 4), ...le(f.fileLimit, 4), ...le(f.txXid, 2), ...le(f.rxXid, 2), ...str(f.call)];
      break;
    case "sent": op = 0x82; body = [...le(f.ref, 2), f.result, f.parts, ...le(f.msgId, 4)]; break;
    case "txNeed": op = 0x83; body = [...le(f.xid, 2), f.index, f.count]; break;
    case "txState": op = 0x84; body = [...le(f.xid, 2), f.state, f.reason, f.done, f.total]; break;
    case "rxOffer":
      op = 0x85;
      body = [...le(f.xid, 2), ...str(f.sender), f.kind, f.format, ...le(f.size, 4), f.blockLength, ...f.digest, ...str(f.name)];
      break;
    case "rxData": op = 0x86; body = [...le(f.xid, 2), f.index, ...f.data]; break;
    case "rxState": op = 0x87; body = [...le(f.xid, 2), f.state, f.reason, f.done, f.total]; break;
    case "error": op = 0x8a; body = [f.operation, ...le(f.ref, 2), f.reason]; break;
    case "proofRx": op = 0x88; body = [...str(f.sender), ...f.body]; break;
    case "keyRx": op = 0x89; body = [...str(f.sender), ...f.body]; break;
    default: throw new Error("not needed in tests");
  }
  return Uint8Array.from([0x4d, 3 + body.length, op, ...body]);
}

export const stateBytes = (p: Partial<Extract<NodeFrame, { op: "state" }>> = {}): Uint8Array =>
  nodeBytes({
    op: "state", apiVersion: 1, listen: 5, features: 31, blockLength: 50, textMax: 200, imageLimit: 25000, voiceLimit: 9000,
    fileLimit: 25000, txXid: 0, rxXid: 0, call: "DK5EN-1", ...p,
  });

export const opOf = (f: Uint8Array): number => f[2];
export const xidOf = (f: Uint8Array): number => f[3] | (f[4] << 8);
export const flush = async (): Promise<void> => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };
export const adv = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); await flush(); };
export const objParams = (n = 2000): { dest: string; kind: Kind; format: number; name: string; data: Uint8Array } =>
  ({ dest: "DL1ABC", kind: Kind.image, format: 1, name: "p.jpg", data: sample(n) });
export const textParams = (text: string, priority: 0 | 1 | 2 = 0): { text: string; dst: string; priority: 0 | 1 | 2; sign: boolean } =>
  ({ text, dst: "DL1ABC", priority, sign: false });

export interface Kit {
  s: Mc5Session;
  sent: Uint8Array[]; // every frame the session wrote to the node, in order
  calls: string[]; // order of database and send calls
  blocks: MemStore;
  xids: MemXids;
  statuses: boolean[];
  progress: { p: TransferProgress; id: number | null }[];
  stored: { objectId: number; key: ObjectKey; meta: ObjectMeta }[];
  texts: TextEntry[];
  logs: string[];
  db: {
    textRows: Map<number, TextEntry>; saveFails: boolean; saveHangs: boolean; loaded: TextEntry[];
    objStates: { id: number; state: TransferStateName; reason: number }[]; added: number[]; addFails: boolean; addGate: Promise<void> | null; loadGate: Promise<void> | null;
    failRunning: number;
    failState: string | null; // setSentState throws once for this state
  };
  net: { fail: boolean; hang: boolean; delay: Promise<void> | null };
  blocked: Set<string>;
}

export function kit(hooks?: Mc5Hooks): Kit {
  const k = {
    sent: [], calls: [], blocks: new MemStore(), xids: new MemXids(), statuses: [], progress: [], stored: [], texts: [], logs: [],
    db: {
      textRows: new Map(), saveFails: false, saveHangs: false, loaded: [], objStates: [], added: [], addFails: false, addGate: null, loadGate: null,
      failRunning: 0, failState: null,
    },
    net: { fail: false, hang: false, delay: null }, blocked: new Set(),
  } as unknown as Kit;
  let n = 0;
  const deps: Mc5SessionDeps = {
    send: async (f) => {
      if (k.net.hang) return new Promise<boolean>(() => undefined);
      if (k.net.delay) await k.net.delay;
      if (k.net.fail) return false;
      k.sent.push(f);
      k.calls.push(`send ${f[2]}`);
      return true;
    },
    blocks: k.blocks, xids: k.xids,
    texts: {
      save: async (e) => {
        if (k.db.saveHangs) return new Promise<void>(() => undefined);
        if (k.db.saveFails) throw new Error(`disk full for ${e.text}`);
        k.db.textRows.set(e.id, e);
      },
      load: async () => { await k.db.loadGate; return k.db.loaded; },
      remove: async (id) => { k.db.textRows.delete(id); },
    },
    objects: {
      addSent: async () => {
        k.calls.push("addSent");
        if (k.db.addGate) await k.db.addGate;
        if (k.db.addFails) throw new Error("db broken");
        k.db.added.push(1);
        return 100 + k.db.added.length;
      },
      setSentState: async (id, state, reason) => {
        if (k.db.failState === state) {
          k.db.failState = null;
          throw new Error("db busy");
        }
        k.db.objStates.push({ id, state, reason });
      },
      failRunning: async () => { k.db.failRunning += 1; k.calls.push("failRunning"); },
    },
    isBlocked: (c) => k.blocked.has(c),
    now: () => Date.now(), sha256, random: () => ((n += 7919) % 65535) / 65535,
    events: {
      status: (s) => { k.statuses.push(s.available); },
      transfer: (p, id) => { k.progress.push({ p, id }); },
      stored: (e) => { k.stored.push(e); },
      text: (e) => { k.texts.push(e); },
      log: (level, msg) => { k.logs.push(`${level} ${msg}`); },
    },
    hooks,
  };
  k.s = new Mc5Session(deps);
  return k;
}

/** The session, a fake node and the link between them; one step is one second of fake time. */
export class Wired {
  k = kit();
  node = new FakeNode();
  read = 0;
  linkUp = true;

  constructor() {
    this.node.bl = 50;
  }

  async connect(): Promise<void> {
    await this.k.s.start();
    this.k.s.connected(true);
    this.linkUp = true;
    await this.step();
  }

  /** Frames written so far are given to the node, the node ticks, its frames go to the session, then a second passes. */
  async step(): Promise<void> {
    await flush();
    if (this.linkUp) {
      for (const f of this.k.sent.slice(this.read)) this.node.receive(f);
    }
    this.read = this.k.sent.length;
    this.node.tick();
    for (const f of this.node.out.splice(0)) if (this.linkUp) this.k.s.onFrame(nodeBytes(f));
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
  }

  async run(until: () => boolean, max = 3000): Promise<number> {
    for (let i = 0; i < max; i += 1) {
      if (until()) return i;
      await this.step();
    }
    throw new Error(`no end after ${max} steps`);
  }

  /** The link is gone for `seconds`: nothing passes, the session is told, afterwards the node says hello again. */
  async drop(seconds: number): Promise<void> {
    this.linkUp = false;
    this.k.s.connected(false);
    this.node.out.length = 0;
    this.read = this.k.sent.length;
    for (let i = 0; i < seconds; i += 1) await this.step();
    this.linkUp = true;
    this.k.s.connected(true);
  }
}

/** A started session with the link up and a STATE (mode 5, all features) read. */
export async function up(k: Kit, state: Parameters<typeof stateBytes>[0] = {}): Promise<void> {
  await k.s.start();
  k.s.connected(true);
  await flush();
  k.s.onFrame(stateBytes(state));
  await flush();
}

/** A frame of the form the node gets (the operation at 2, a number at 3 and 4, a tag at 5). */
export const fr = (op: number, tag = 0, xid = 1): Uint8Array => Uint8Array.from([6, 0x4d, op, xid & 0xff, xid >> 8, tag]);

interface Pending { frame: Uint8Array; done: (ok: boolean | Error) => void }

/** A send queue whose writes settle when the test says so. */
export function queueRig(max?: number) {
  const writes: Pending[] = [];
  const logs: string[] = [];
  let open = 0;
  let overlap = 0;
  const lost: string[] = [];
  const q = new SendQueue(
    (frame) => new Promise<boolean>((res, rej) => {
      open += 1;
      overlap = Math.max(overlap, open);
      writes.push({ frame, done: (ok) => { open -= 1; if (ok instanceof Error) rej(ok); else res(ok); } });
    }),
    () => Date.now(), (l, m) => logs.push(`${l} ${m}`), max, (f, tried) => lost.push(`${f[2]}.${f[5]}${tried ? "?" : ""}`),
  );
  const finish = async (ok: boolean | Error = true): Promise<void> => { writes.at(-1)?.done(ok); await flush(); };
  const order = (): string[] => writes.map((w) => `${w.frame[2]}.${w.frame[5]}`);
  return { q, writes, logs, lost, finish, order, overlap: () => overlap };
}
