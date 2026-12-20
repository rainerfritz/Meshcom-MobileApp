// The MeshCom 5 part of the app: one session, wired to the database, the store for the user interface, the link to the
// node and the screen lock. The only file that knows all of them. The user interface calls the functions at the end and
// reads Mc5Store; Connect.tsx hands over every frame of the node (mc5Frame).
import { KeepAwake } from "@capacitor-community/keep-awake";
import { sha256 } from "@noble/hashes/sha2.js";
import DatabaseService from "../DBservices/DataBaseService";
import mc5Db from "../DBservices/Mc5Db";
import type { Mc5Db } from "../DBservices/Mc5Db";
import type { SentState } from "../DBservices/mc5/objects";
import AppActiveState from "../store/AppActive";
import BLEconnStore from "../store/BLEconnected";
import BleConfigFinish from "../store/BLEConfFin";
import Mc5Store, { addObject, dropText, markSeen, putMark, putNotice, putText, putTransfer, setKeys, setObjects, setStatus, tick, updateMc5 } from "../store/Mc5Store";
import TransportStore from "../transport/TransportStore";
import ConfigObject from "../utils/ConfigObject";
import LogS from "../utils/LogService";
import { KeepAwakeGuard } from "./keepAwake";
import type { KeepAwakePlugin } from "./keepAwake";
import { keySecret } from "./keySecret";
import type { SecretBackend } from "./keyService";
import { Mc5Session } from "./session";
import { guarded, reasonOf, safe } from "./sessionGuard";
import { Signing } from "./signing";
import { Reason } from "./types";
import type { SendFrame, TransferStateName } from "./types";

const FRAME_LINK = 0x4d;

export interface Mc5AppDeps {
  db: Mc5Db;
  send: SendFrame;
  isBlocked(call: string): boolean;
  awake: KeepAwakePlugin;
  log(level: number, msg: string): void;
  now?: () => number;
  secret?: SecretBackend;
}

// the database knows one state for everything that has not ended
const ENDED: readonly TransferStateName[] = ["done", "refused", "cancelled", "failed"];
const sentState = (s: TransferStateName): SentState => (ENDED.includes(s) ? (s as SentState) : "waiting");

export class Mc5App {
  readonly session: Mc5Session;
  readonly signing: Signing;
  private readonly guard: KeepAwakeGuard;
  private readonly now: () => number;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private loaded: Promise<void> = Promise.resolve();
  private keysLoaded: Promise<void> | null = null;

  constructor(private readonly d: Mc5AppDeps) {
    const { db } = d;
    this.now = d.now ?? Date.now;
    this.guard = new KeepAwakeGuard(d.awake, this.now);
    this.signing = new Signing({
      db, secret: d.secret ?? keySecret(), log: d.log, now: this.now, steady: () => performance.now(), random: Math.random,
      status: () => this.session.status(),
      send: (f) => this.session.sendFrame(f),
      keysChanged: (v) => updateMc5((m) => setKeys(m, v)),
      mark: (mk, force) => updateMc5((m) => putMark(m, mk, force)),
      notice: (n) => updateMc5((m) => putNotice(m, n)),
    });
    const signed = this.signing.hooks();
    this.session = new Mc5Session({
      send: d.send, blocks: db.blocks, xids: db.xids, isBlocked: (c) => d.isBlocked(c), now: this.now, sha256, random: Math.random,
      texts: {
        save: (e) => db.texts.save(e), load: () => db.texts.list(),
        remove: async (id) => { await db.texts.remove(id); },
      },
      objects: {
        addSent: async (o) => {
          const id = await db.objects.addSent({
            peer: o.peer, ownCall: o.ownCall, kind: o.meta.kind, format: o.meta.format, name: o.meta.name, data: o.data,
          });
          this.reload();
          return id;
        },
        setSentState: async (id, state, reason) => {
          await db.objects.setSentState(id, sentState(state), reason);
          this.reload();
        },
        failRunning: () => db.objects.closeInterrupted(Reason.timeout),
      },
      events: {
        status: (s) => {
          db.setOwnCall(s.call);
          const before = Mc5Store.getRawState().status;
          updateMc5((m) => setStatus(m, s));
          if (s.call !== before.call) this.showKeys(); // what is sent and when depends on the callsign
        },
        transfer: (p, objectId) => { this.guard.onTransfer(p); updateMc5((m) => putTransfer(m, p, this.now(), objectId)); },
        stored: (e) => { void this.refresh(e.objectId); },
        text: (e) => { this.signing.text(e); updateMc5((m) => putText(m, e)); },
        log: d.log,
      },
      hooks: { ...signed, tick: () => { updateMc5((m) => tick(m, this.now())); signed.tick?.(); } },
    });
  }

  /**
   * The session starts at once and the link works whatever the database does: the calls of the database are only
   * issued here (it runs them one after the other: housekeeping, the texts, the interrupted objects, the list) and
   * never waited for. The objects are shown as soon as they are read.
   */
  start(): void {
    this.stopped = false;
    this.ticker ??= setInterval(() => this.onTick(), 1000);
    void guarded(() => this.d.db.housekeeping()).catch((e: unknown) => this.d.log(4, `housekeeping failed: ${reasonOf(e)}`));
    const started = guarded(() => this.session.start()).catch((e: unknown) => this.d.log(4, `session start failed: ${reasonOf(e)}`));
    this.keysLoaded ??= this.signing.load(); // never rejects; the place of the private key opens with the main database
    this.loaded = started.then(() => guarded(() => this.refresh(null))).catch(() => undefined);
  }

  /** The link to the node went up (the hello is sent) or down. */
  link(up: boolean): void {
    this.session.connected(up);
    if (!up) this.signing.linkLost();
    this.guard.linkChanged(up);
  }

  /** Resolves when the start has read everything from the database (tests; the start does not wait for it). */
  whenLoaded(): Promise<void> {
    return this.loaded;
  }

  private onTick(): void {
    this.guard.tick();
    if (this.stopped && this.guard.settled && this.ticker !== null) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  stop(): void {
    this.stopped = true;
    this.session.stop();
    this.guard.stop();
    this.onTick();
  }

  private showKeys(): void {
    updateMc5((m) => (m.keys.ready ? setKeys(m, this.signing.keys.view()) : m));
  }

  /** "Clear Text Msgs": the marks go with the messages they stand at. */
  async clearMarks(): Promise<void> {
    this.signing.proofs.clear();
    updateMc5((m) => ({ ...m, marks: {} }));
    await this.d.db.marks.removeAll();
  }

  private reload(): void {
    void this.refresh(null);
  }

  /** The list from the database (storing one object can remove older ones). `incoming`: the object that has just come in. */
  async refresh(incoming: number | null): Promise<void> {
    try {
      const list = await this.d.db.objects.list();
      const fresh = list.find((o) => o.id === incoming);
      updateMc5((m) => setObjects(fresh ? addObject(m, fresh) : m, list));
    } catch (e) {
      this.d.log(4, `objects not read: ${e instanceof Error ? e.name : "error"}`);
    }
  }

  async removeText(id: number): Promise<void> {
    await this.session.removeText(id);
    updateMc5((m) => dropText(m, id));
  }

  async removeObject(id: number): Promise<void> {
    await this.d.db.objects.remove(id);
    await this.refresh(null);
  }

  objectData(id: number): Promise<Uint8Array | null> {
    return this.d.db.objects.data(id);
  }

  /** All objects on the screen are read. One that comes in meanwhile has a higher id and stays unseen. */
  async markSeen(): Promise<void> {
    const last = Mc5Store.getRawState().objects.reduce((n, o) => (o.direction === 1 && !o.seen ? Math.max(n, o.id) : n), 0);
    if (last === 0) return;
    updateMc5((m) => markSeen(m, last));
    await this.d.db.objects.markSeen(last);
  }
}

// ---------------------------------------------------------------- the one instance of the app

let app: Mc5App | null = null;

export function mc5App(): Mc5App {
  app ??= new Mc5App({
    db: mc5Db,
    send: async (frame) => {
      await TransportStore.send(new DataView(frame.buffer, frame.byteOffset, frame.byteLength), ConfigObject.getBleDevId());
      return true;
    },
    isBlocked: (call) => DatabaseService.isBlocked(call.toUpperCase(), "DM"),
    awake: KeepAwake,
    log: (level, msg) => LogS.log(level <= 4 ? 1 : 0, "MC5 - " + msg),
  });
  return app;
}

// The link: down through BLEconnStore.ble_connected = false, up only after the hello frame was sent (before it the node
// drops our frames): Connect.tsx calls mc5HelloSent(). One that comes before startMc5() is remembered.
let helloSent = false;
let started = false;
let unsubscribe: (() => void)[] = [];

/** Connect.tsx: the hello frame was sent on this link. Twice for one link does no harm. */
export function mc5HelloSent(): void {
  if (!BLEconnStore.getRawState().ble_connected) return; // the link dropped while the hello was being sent
  helloSent = true;
  if (started) mc5App().link(true);
}

/** Once at app start. The link and the end of the config sync are followed through their stores, for BLE and LAN alike. */
export async function startMc5(): Promise<void> {
  if (started) return;
  started = true;
  const a = mc5App();
  a.start();
  unsubscribe = [
    BLEconnStore.subscribe((s) => s.ble_connected, (up) => {
      if (!up) a.link(false);
    }),
    AppActiveState.subscribe((s) => s.active, (active) => { if (!active) a.signing.hurry(); }),
    BleConfigFinish.subscribe((s) => s.BleConfFin, (fin) => { if (fin) a.session.configDone(); }),
  ];
  a.link(helloSent && BLEconnStore.getRawState().ble_connected);
}

/** For tests: forget the one instance and the link; `next` is the app to use, null: a new one on the first call. */
export function resetMc5ForTests(next: Mc5App | null = null): void {
  for (const off of unsubscribe) off();
  unsubscribe = [];
  app?.stop();
  app = next;
  helloSent = false;
  started = false;
}

/** Every frame of the node, before the old parser. true: a 0x4D frame, nothing for the old parser, also when the session fails. */
export function mc5Frame(frame: DataView): boolean {
  const raw = new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength);
  safe((_l, m) => LogS.log(1, "MC5 - " + m), "frame", () => { mc5App().session.onFrame(raw.slice()); });
  return raw[0] === FRAME_LINK; // a frame of another kind always goes on to the old parser
}
