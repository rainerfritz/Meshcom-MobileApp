// The MeshCom 5 session: connects the finished modules (link, transfers, text sender) with the node. No React, no store,
// no plugin: everything comes in through the dependencies. Contract: docs/mc5/mc5-app-api.md.
//
// - QUERY: when the link comes up, three times 3 s apart until a STATE comes; again after configDone(). No STATE: not
//   available, and nothing else leaves the app. A STATE that comes later or by itself counts. Mode and features are
//   those of the newest STATE; one that cannot be parsed means "not available" and forgets the old values, and asks again
//   (at most once a minute). Frames of the node that come while the link is down are ignored.
// - Only listen mode 5 is available. In mode 4 nothing of MeshCom 5 is sent (also no text with priority 0).
// - Frames to the node: one queue (sessionQueue.ts). Frames that were made for an older link are dropped (epoch).
// - Frames from the node: onFrame() is synchronous. The promises of the transfer logic are applied as each one settles.
// - A STATE that names another callsign than the running things started under: the transfers end, the queue is emptied,
//   the texts that waited end (nothing of the old node may go on through the new one).
// - Own objects: addSent() before TX_START (sessionObjects.ts); effects of other transfer calls that carry TX_START or
//   TX_DATA are held back while a start() waits for it.
import { buildQuery, LinkError, parseNodeFrame } from "./link";
import { parseRawText } from "./rawText";
import { TransferEffects } from "./sessionEffects";
import { reasonOf, safe } from "./sessionGuard";
import { SentObjects } from "./sessionObjects";
import { classOf, isCancelOut, isSignFrame, isTextFrame, isTxFrame, OP_QUERY, refOfFrame, SendQueue, xidOfFrame } from "./sessionQueue";
import { TextPipe } from "./sessionSend";
import { Mc5Error } from "./sessionTypes";
import type { Mc5SessionDeps, SendTextParams, StartObjectParams } from "./sessionTypes";
import { TextSender } from "./textSender";
import { Transfers } from "./transfer";
import { Feature, Kind, Reason } from "./types";
import type { Direction, Mc5Status, NodeFrame, StateFrame, TextEntry, TransferEffect } from "./types";

export const QUERY_EVERY_MS = 3_000;
export const QUERIES_MAX = 3;
export const TICK_MS = 1_000;
export const BAD_STATE_ASK_MS = 60_000; // an unparseable STATE asks again, at most this often
const FRAME_STATE = 0x81;
const FRAME_TEXT = 0x40;
const FRAME_LINK = 0x4d;

const NONE: Mc5Status = {
  available: false, listen: null, features: 0, blockLength: 0, textMax: 0, imageLimit: 0, voiceLimit: 0, fileLimit: 0, call: "",
};
const FEATURE_OF: Readonly<Record<Kind, number>> = { [Kind.image]: Feature.image, [Kind.voice]: Feature.voice, [Kind.file]: Feature.file };

export class Mc5Session {
  private readonly queue: SendQueue;
  private readonly transfers: Transfers;
  private readonly pipe: TextPipe;
  private readonly objects: SentObjects;
  private readonly fx: TransferEffects;
  private st: Mc5Status = { ...NONE };
  private shown = "";
  private up = false;
  private epoch = 0;
  private awaiting = false;
  private queries = 0;
  private lastQuery = 0;
  private textDown = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private stopped = false;
  private loading: Promise<void> | null = null;
  private nodeGen = 0; // counts changes of the node
  private owner = ""; // callsign of the node the running things started under
  private badAskAt: number | null = null;

  constructor(private readonly d: Mc5SessionDeps) {
    this.queue = new SendQueue((f) => d.send(f), d.now, (l, m) => this.log(l, m), undefined, (f, tried) => {
      if (isSignFrame(f)) safe((l, m) => this.log(l, m), "hook lost", () => this.d.hooks?.lost?.(f[2] as number, refOfFrame(f), tried));
    });
    this.transfers = new Transfers({ store: d.blocks, xids: d.xids, now: d.now, sha256: d.sha256, random: d.random, isBlocked: d.isBlocked });
    this.objects = new SentObjects(d.objects, (l, m) => this.log(l, m), d.now);
    this.fx = new TransferEffects({ queue: this.queue, objects: this.objects, events: d.events, log: (l, m) => this.log(l, m), put: (f, e) => this.put(f, e) });
    this.pipe = new TextPipe({
      sender: new TextSender({ now: d.now, firstRef: 1 + Math.floor(d.random() * 65535) }),
      store: d.texts, events: d.events, hooks: d.hooks ?? {}, log: (l, m) => this.log(l, m),
      push: (frames) => this.pushText(frames, this.epoch), now: d.now,
      dropRef: (ref) => { this.queue.dropIf((f) => isTextFrame(f) && refOfFrame(f) === ref); },
    });
  }

  // ------------------------------------------------------------------ life

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.queue.open();
    if (this.stopped && this.up) this.askAgain(); // the link may have come up while stopped: its QUERY was refused
    this.stopped = false;
    this.timer = setInterval(() => this.tick(), TICK_MS); // stop() has cleared the old one
    this.loading ??= this.load();
    await this.loading; // only for the caller: the link works before the database has answered
  }

  private async load(): Promise<void> {
    await this.pipe.load();
    await this.objects.failRunning();
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.queue.close();
    this.stopped = true;
    this.epoch += 1;
  }

  status(): Mc5Status {
    return { ...this.st };
  }

  /** The link to the node went up or down. Every call with false counts as a disconnect. */
  connected(up: boolean): void {
    if (up === this.up && up) return;
    this.up = up;
    this.epoch += 1;
    if (up) {
      safe((l, m) => this.log(l, m), "hook linkUp", () => this.d.hooks?.linkUp?.());
      this.askAgain();
      return;
    }
    this.awaiting = false;
    this.queue.clear();
    this.transfers.linkLost();
    this.pipe.linkLost();
    this.textDown = true;
    this.setStatus({ ...this.st, available: false });
  }

  /** The configuration of the node is read; the node may answer QUERY differently now. */
  configDone(): void {
    if (this.up) this.askAgain();
  }

  // ------------------------------------------------------------------ from the node

  /** Every frame of the node, before the old parser. true: a 0x4D frame, fully handled. Never throws. */
  onFrame(raw: Uint8Array): boolean {
    if (!this.running) return false;
    try {
      return this.handle(raw);
    } catch (e) {
      this.log(4, `frame not handled: ${reasonOf(e)}`);
      return false;
    }
  }

  private handle(raw: Uint8Array): boolean {
    if (raw.length === 0) return false;
    if (raw[0] === FRAME_TEXT) {
      const text = this.d.hooks?.rawText === undefined ? null : parseRawText(raw);
      if (text !== null) safe((l, m) => this.log(l, m), "hook rawText", () => this.d.hooks?.rawText?.(text));
      return false;
    }
    if (raw[0] !== FRAME_LINK) return false;
    if (!this.up) return true; // a late frame of a link that is gone: handled, without effect
    let frame: NodeFrame | null = null;
    try {
      frame = parseNodeFrame(raw);
    } catch (e) {
      if (!(e instanceof LinkError)) throw e;
      this.log(6, "bad MeshCom 5 frame");
      if (raw[2] === FRAME_STATE) {
        this.setState(null);
        this.askAfterBadState();
      }
      return true;
    }
    if (frame !== null) this.dispatch(frame);
    return true;
  }

  private dispatch(f: NodeFrame): void {
    const log = (l: number, m: string): void => this.log(l, m);
    switch (f.op) {
      case "sent": this.pipe.onFrame(f); return;
      case "proofRx": case "keyRx":
        if (this.d.isBlocked(f.sender)) return;
        safe(log, `hook ${f.op}`, () => (f.op === "proofRx" ? this.d.hooks?.proof?.(f) : this.d.hooks?.key?.(f)));
        return;
      case "state": this.setState(f); break;
      case "error":
        this.pipe.onFrame(f);
        safe(log, "hook error", () => this.d.hooks?.error?.(f));
        break;
      default: break;
    }
    this.fx.parts(this.transfers.frameParts(f), this.epoch);
  }

  private askAfterBadState(): void {
    const now = this.d.now();
    if (this.badAskAt !== null && now >= this.badAskAt && now - this.badAskAt < BAD_STATE_ASK_MS) return;
    this.badAskAt = now;
    this.askAgain();
  }

  /** Another node: what ran on the old one ends, nothing of it goes on through the new one. Before the STATE reaches the transfers. */
  private nodeChanged(): void {
    this.nodeGen += 1;
    this.epoch += 1; // effects of the old node that are still on their way are void
    this.queue.clear();
    this.pipe.nodeChanged();
    for (const p of this.transfers.active()) if (p.direction === 0) void this.endOld(this.transfers.abortOut(p.xid, Reason.otherNode));
    void this.endOld(this.transfers.abortIn(Reason.otherNode));
  }

  private endOld(ended: Promise<TransferEffect[]>): Promise<void> {
    return ended.then(
      (effects) => this.fx.apply(effects, this.epoch, true),
      (e: unknown) => this.log(4, `transfer not ended: ${reasonOf(e)}`),
    );
  }

  private setState(f: StateFrame | null): void {
    this.awaiting = false;
    if (f === null) this.setStatus({ ...NONE });
    else {
      if (f.call !== "") {
        if (this.owner !== "" && f.call !== this.owner) this.nodeChanged();
        this.owner = f.call;
      }
      this.pipe.setTextMax(f.textMax);
      this.setStatus({
        available: f.listen === 5, listen: f.listen, features: f.features, blockLength: f.blockLength, textMax: f.textMax,
        imageLimit: f.imageLimit, voiceLimit: f.voiceLimit, fileLimit: f.fileLimit, call: f.call,
      });
    }
    if (!this.st.available) {
      this.queue.dropIf((fr) => fr[2] !== OP_QUERY); // a mode change in the middle: nothing of MeshCom 5 stays queued
      this.pipe.linkLost();
      this.textDown = true;
    } else if (this.textDown) {
      this.textDown = false;
      this.pipe.linkUp();
    }
  }

  private setStatus(s: Mc5Status): void {
    this.st = s;
    const key = JSON.stringify(s);
    if (key === this.shown) return;
    this.shown = key;
    safe((l, m) => this.log(l, m), "event status", () => this.d.events.status({ ...s }));
  }

  // ------------------------------------------------------------------ to the node

  private askAgain(): void {
    this.awaiting = true;
    this.queries = 0;
    this.ask();
  }

  private ask(): void {
    this.queries += 1;
    this.lastQuery = this.d.now();
    this.queue.push([buildQuery()], 2);
  }

  /** A frame of the transfer logic or a hook. Not for a link that is gone, not while MeshCom 5 is off. */
  private put(frame: Uint8Array, epoch: number): boolean {
    if (!this.running || epoch !== this.epoch || !this.up || !this.st.available) return false;
    if (isCancelOut(frame)) this.queue.dropIf((f) => isTxFrame(f) && xidOfFrame(f) === xidOfFrame(frame));
    return this.queue.push([frame], classOf(frame));
  }

  private pushText(frames: Uint8Array[], epoch: number): void {
    if (!this.running || epoch !== this.epoch || !this.up || !this.st.available) return;
    this.queue.push(frames, classOf(frames[0] as Uint8Array));
  }

  /** For the hooks (proofs, keys). false: not queued. */
  sendFrame(frame: Uint8Array): boolean {
    return this.put(frame, this.epoch);
  }

  // ------------------------------------------------------------------ transfers

  /** Errors: Mc5Error (not_available, feature_missing, too_big), TransferError, TextError. */
  async startObject(p: StartObjectParams): Promise<{ xid: number; objectId: number | null }> {
    this.require(FEATURE_OF[p.kind] ?? 0);
    await this.loading; // at app start: until the objects of the last run are marked as failed, a new one would be too
    const st = this.require(FEATURE_OF[p.kind] ?? 0);
    const limit = p.kind === Kind.image ? st.imageLimit : p.kind === Kind.voice ? st.voiceLimit : st.fileLimit;
    if (p.data.length > limit) throw new Mc5Error("too_big");
    const epoch = this.epoch;
    const node = this.nodeGen;
    this.fx.holding += 1;
    try {
      const { xid, effects } = await this.transfers.start(p);
      const objectId = await this.objects.add({
        xid, peer: p.dest, ownCall: st.call,
        meta: { kind: p.kind, format: p.format, size: p.data.length, blockLength: st.blockLength, name: p.name }, data: p.data,
      });
      if (!(await this.stillRunning(xid, node))) { // ended while addSent() ran (cancel, mode change, another node)
        this.objects.end(xid, "failed", Reason.otherNode);
        throw new Mc5Error("ended");
      }
      this.fx.apply(effects, epoch, true); // TX_START only now
      return { xid, objectId };
    } finally {
      this.fx.holding -= 1;
    }
  }

  private async stillRunning(xid: number, node: number): Promise<boolean> {
    if (node !== this.nodeGen) {
      await this.endOld(this.transfers.abortOut(xid, Reason.otherNode)); // begun on the old node, after the change was seen
      return false;
    }
    return this.transfers.active().some((a) => a.direction === 0 && a.xid === xid);
  }

  async cancelObject(direction: Direction, xid: number): Promise<void> {
    this.fx.apply(await this.transfers.cancel(direction, xid), this.epoch, true);
  }

  // ------------------------------------------------------------------ texts

  /** Errors: Mc5Error (not_available, feature_missing, too_big) or TextError. Priority 0 needs mode 5 as well. */
  async sendText(p: SendTextParams): Promise<TextEntry> {
    const st = this.require((p.priority > 0 ? Feature.prio : 0) | (p.sign ? Feature.proof : 0));
    if (new TextEncoder().encode(p.text).length > st.textMax) throw new Mc5Error("too_big");
    return this.pipe.send(p, st.textMax);
  }

  async retryText(id: number): Promise<void> {
    this.require(0);
    this.pipe.retry(id);
  }

  async removeText(id: number): Promise<void> {
    this.pipe.remove(id);
  }

  private require(feature: number): Mc5Status {
    if (!this.running || !this.up) throw new Mc5Error("not_connected");
    if (!this.st.available) throw new Mc5Error("not_available");
    if (feature !== 0 && (this.st.features & feature) !== feature) throw new Mc5Error("feature_missing");
    return this.st;
  }

  // ------------------------------------------------------------------ time

  private tick(): void {
    try {
      this.queue.tick();
      this.objects.tick();
      if (this.up && this.awaiting && this.queries < QUERIES_MAX) {
        const gap = this.d.now() - this.lastQuery;
        if (gap >= QUERY_EVERY_MS || gap < 0) this.ask();
      }
      this.pipe.tick();
      this.fx.parts(this.transfers.tickParts(), this.epoch);
      safe((l, m) => this.log(l, m), "hook tick", () => this.d.hooks?.tick?.());
    } catch (e) {
      this.log(3, `tick failed: ${reasonOf(e)}`);
    }
  }

  private log(level: number, msg: string): void {
    try {
      this.d.events.log(level, msg);
    } catch {
      // a log that fails is not worth a second log
    }
  }
}
