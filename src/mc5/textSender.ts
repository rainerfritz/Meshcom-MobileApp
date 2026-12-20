// Outgoing texts (contract: docs/mc5/mc5-app-api.md, "Text with EMCOM priority"). Pure: effects are return values.
//
// One text waits for its answer at a time, the others wait behind it. The node answers every complete text with SENT or
// ERROR. What this file does about silence and about ERROR:
// - Nothing within 5 s: all pieces again, same reference. 3 sends in all, then "not_confirmed" (the node may have sent it).
// - The node knows a repeat for 60 s only. A repeat later than REPEAT_WINDOW_MS after the first send could go out twice, so
//   it is not made: "not_confirmed", the user decides with retry() (new reference). Every repeat goes through repeat().
//   The window is the sum of forward steps of the wall clock, the timers run on AwakeClock: an app that slept counts the
//   sleep for the window and (almost) not for the timers. A clock set back counts as an expired window.
// - A repeat after the window of a text that no send of stayed unanswered (the node refused each one) takes a new reference.
// - A text that waited LATE_MS without going out is "not_sent" (too_late); a changed node ends the queue (nodeChanged).
// - ERROR 10 (missing piece, nothing went on air) and ERROR 2 (busy) are repeated, 10 at once and 2 after 5 s; each counts
//   as one of the 3 sends. Every other reason (9 not listening, 12 too often, 6, unknown ones) is the node's decision:
//   "not_sent" with the number as text. An earlier send that stayed unanswered makes it "not_confirmed" instead.
// - A SENT for a text shown as "not_confirmed" still turns it into "sent".
import { AwakeClock } from "./transferClock";
import { buildSendText, LinkError, MAX_DEST_TEXT } from "./link";
import type { NodeFrame, Priority, TextEntry } from "./types";

export const ANSWER_MS = 5_000;
export const BUSY_MS = 5_000;
export const SENDS_MAX = 3;
export const REPEAT_WINDOW_MS = 50_000; // the node keeps a text for 60 s; stay clear of the edge
export const REF_KEEP_MS = 60_000;
export const WAITING_MAX = 20;
export const LATE_MS = 600_000;
export const DEFAULT_TEXT_MAX = 200;

const OP_SEND_TEXT = 0x02;
const ERR_BUSY = 2;
const ERR_BAD_FRAME = 10;

export type TextErrorReason = "empty" | "too_long" | "bad_dest" | "command" | "queue_full";

export class TextError extends Error {
  constructor(readonly reason: TextErrorReason) {
    super(`text refused: ${reason}`);
    this.name = "TextError";
  }
}

export type TextEffect =
  | { type: "send"; frame: Uint8Array }
  | { type: "entry"; entry: TextEntry }
  | { type: "sent"; entry: TextEntry; msgId: number; parts: number };

interface Item {
  e: TextEntry;
  frames: Uint8Array[];
  active: boolean; // its turn has come: sent at least once
  sends: number;
  lastSend: number; // AwakeClock
  unanswered: boolean; // a send stayed without answer or may have been lost: the text may be on air
  firstAcc: number; backs: number; // forward clock and number of steps back at the first send (or at the new reference)
  queuedAcc: number; // forward clock when the text started to wait
  /** A retry that waits: e.ref is still the old reference (a late SENT for it counts) until the retry goes out. */
  pending: { ref: number; frames: Uint8Array[]; before: "not_sent" | "not_confirmed" } | null;
  retryAt: number | null; // ERROR 2: again at this AwakeClock time
}

const encoder = new TextEncoder();

const copy = (e: TextEntry): TextEntry => ({ ...e });

function validDest(dst: string): boolean {
  if (dst.length === 0 || encoder.encode(dst).length > MAX_DEST_TEXT) return false;
  for (let i = 0; i < dst.length; i += 1) {
    const c = dst.charCodeAt(i);
    if (c <= 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x3a || c === 0x3e || c === 0x2c) return false;
  }
  return true;
}

export class TextSender {
  private readonly clock: AwakeClock;
  private items: Item[] = [];
  private nextId: number;
  private acc = 0; // sum of the forward steps of the wall clock, and the number of steps back
  private backs = 0;
  private lastWall: number;
  private nextRef: number;
  private up = true;
  private textMax: number;
  private readonly refUsed = new Map<number, number>(); // reference -> wall ms of its last use

  constructor(private readonly opts: { now: () => number; firstRef: number; textMax?: number }) {
    this.clock = new AwakeClock(opts.now);
    this.nextRef = (Math.trunc(opts.firstRef) & 0xffff) || 1;
    this.textMax = opts.textMax ?? DEFAULT_TEXT_MAX;
    this.lastWall = opts.now();
    this.nextId = Math.max(1, Math.floor(this.lastWall));
  }

  /** The limit of the node (each STATE). Until it is known, 200. */
  setTextMax(n: number): void {
    if (Number.isSafeInteger(n) && n > 0) this.textMax = n;
  }

  send(
    p: { text: string; dst: string; priority: Priority; sign: boolean }, limits: { textMax: number },
  ): { entry: TextEntry; effects: TextEffect[] } {
    this.sync();
    this.setTextMax(limits.textMax);
    this.check(p.text, p.dst, p.priority);
    if (this.queued() >= WAITING_MAX) throw new TextError("queue_full");
    const ref = this.takeRef();
    const frames = this.build(ref, p.priority, p.dst, p.text);
    // Ids come from the clock (ms), never lower than the last one: they stay above every id of an earlier run, also one whose
    // row was pruned, and send() before restore() cannot meet a stored id (a clash is renumbered in restore()).
    const id = Math.max(this.nextId, Math.floor(this.opts.now()));
    this.nextId = id + 1;
    const e: TextEntry = {
      id, ref, state: "waiting", reason: null, dst: p.dst, text: p.text, priority: p.priority, sign: p.sign, at: this.opts.now(),
      msgId: null,
    };
    this.items.push(this.item(e, frames));
    const effects: TextEffect[] = [];
    this.pump(effects);
    return { entry: copy(e), effects };
  }

  onFrame(frame: NodeFrame): TextEffect[] {
    this.sync();
    const out: TextEffect[] = [];
    if (frame.op === "sent") this.onSent(frame.ref, frame.result, frame.parts, frame.msgId, out);
    else if (frame.op === "error" && frame.operation === OP_SEND_TEXT) this.onError(frame.ref, frame.reason, out);
    return out;
  }

  linkLost(): void {
    this.sync();
    this.up = false;
  }

  linkUp(): TextEffect[] {
    this.sync();
    if (this.up) return [];
    this.up = true;
    const out: TextEffect[] = [];
    const it = this.current();
    // the node may have answered into the void: ask again, if it still knows the text
    if (it !== undefined && it.retryAt === null) this.repeat(it, true, "link_lost", out);
    this.pump(out);
    return out;
  }

  tick(): TextEffect[] {
    this.sync();
    this.clock.tick();
    const out: TextEffect[] = [];
    const it = this.current();
    if (it !== undefined) {
      const now = this.clock.now();
      if (it.retryAt !== null) {
        if (this.over(it) && it.unanswered) this.settle(it, "not_confirmed", "no_answer", out);
        else if (this.up && now >= it.retryAt) this.repeat(it, false, "no_answer", out);
      } else if (this.over(it) || (now - it.lastSend >= ANSWER_MS && (it.sends >= SENDS_MAX || this.up))) {
        this.repeat(it, true, "no_answer", out);
      }
    }
    this.pump(out);
    return out;
  }

  remove(id: number): TextEffect[] {
    this.sync();
    const i = this.items.findIndex((it) => it.e.id === id);
    if (i < 0) return [];
    this.items.splice(i, 1);
    const out: TextEffect[] = [];
    this.pump(out);
    return out;
  }

  /** The node is another one now (STATE names another callsign): nothing that waited may go to it, the open text is unknown. */
  nodeChanged(): TextEffect[] {
    this.sync();
    const out: TextEffect[] = [];
    for (const it of this.items) {
      if (it.e.state !== "waiting") continue;
      if (it.active) this.settle(it, "not_confirmed", "node_changed", out);
      else this.drop(it, "node_changed", out);
    }
    return out;
  }

  /**
   * The user's decision for "not_sent" and "not_confirmed": the same text again, with a new reference, at the end of the queue.
   * Throws TextError (too_long, bad_dest, empty, command, queue_full); a refused retry changes nothing.
   */
  retry(id: number): TextEffect[] {
    this.sync();
    const it = this.items.find((x) => x.e.id === id);
    if (it === undefined || (it.e.state !== "not_sent" && it.e.state !== "not_confirmed")) return [];
    if (this.queued() >= WAITING_MAX) throw new TextError("queue_full");
    const e = it.e;
    this.check(e.text, e.dst, e.priority);
    const ref = this.takeRef();
    const frames = this.build(ref, e.priority, e.dst, e.text);
    // e.ref stays until the retry goes out: a late SENT for it proves the text sent and nothing more goes out
    it.pending = { ref, frames, before: e.state === "not_sent" ? "not_sent" : "not_confirmed" };
    Object.assign(it, { active: false, sends: 0, unanswered: false, retryAt: null, queuedAcc: this.acc });
    Object.assign(e, { state: "waiting", reason: null, msgId: null, at: this.opts.now() });
    this.items.splice(this.items.indexOf(it), 1);
    this.items.push(it); // the end of the queue
    const out: TextEffect[] = [{ type: "entry", entry: copy(e) }];
    this.pump(out);
    return out;
  }

  entries(): TextEntry[] {
    return this.items.map((i) => copy(i.e)).sort((a, b) => a.id - b.id);
  }

  /**
   * After an app start. Whether a "waiting" text went out is not known, so it is "not_confirmed": the user decides. Frames are
   * built when a text is sent (retry), not here: the limit of the node is not known yet. May come after send(): an entry
   * whose id is taken by another text gets a new id (the old row stays in the database, the text does not vanish).
   */
  restore(entries: TextEntry[]): void {
    this.sync();
    const wall = this.opts.now();
    for (const src of entries) {
      const same = this.items.find((i) => i.e.id === src.id);
      if (same !== undefined && same.e.ref === src.ref && same.e.at === src.at && same.e.text === src.text) continue;
      const e = copy(src);
      if (e.state === "waiting") Object.assign(e, { state: "not_confirmed", reason: "app_restart" });
      if (same !== undefined) e.id = this.nextId;
      this.items.push(this.item(e, []));
      this.refUsed.set(e.ref, Math.min(e.at, wall));
      this.nextId = Math.max(this.nextId, e.id + 1);
    }
  }

  // ---------------------------------------------------------------- internals

  /** Every public call: the wall clock as the sum of its forward steps. A step back is counted, see over(). */
  private sync(): void {
    const w = this.opts.now();
    if (w > this.lastWall) this.acc += w - this.lastWall;
    else if (w < this.lastWall) this.backs += 1;
    this.lastWall = w;
  }

  private item(e: TextEntry, frames: Uint8Array[]): Item {
    return { e, frames, active: false, sends: 0, lastSend: 0, unanswered: false, retryAt: null, firstAcc: 0, backs: 0,
      queuedAcc: this.acc, pending: null };
  }

  private over(it: Item): boolean {
    return this.acc - it.firstAcc > REPEAT_WINDOW_MS || this.backs !== it.backs;
  }

  private queued(): number {
    return this.items.filter((i) => i.e.state === "waiting" && !i.active).length;
  }

  private check(text: string, dst: string, priority: Priority): void {
    if (text.length === 0) throw new TextError("empty");
    if (text.startsWith("--")) throw new TextError("command");
    if (!validDest(dst) || (priority !== 0 && priority !== 1 && priority !== 2)) throw new TextError("bad_dest");
    if (encoder.encode(text).length > this.textMax) throw new TextError("too_long");
  }

  private build(ref: number, priority: Priority, dst: string, text: string): Uint8Array[] {
    try {
      return buildSendText(ref, priority, dst, text, this.textMax);
    } catch (err) {
      if (!(err instanceof LinkError)) throw err;
      if (/destination/.test(err.message)) throw new TextError("bad_dest");
      if (/longer|pieces/.test(err.message)) throw new TextError("too_long");
      throw new TextError("empty"); // empty, or text that is not valid Unicode
    }
  }

  private takeRef(): number {
    const wall = this.opts.now();
    for (const [ref, at] of this.refUsed) if (wall - at >= REF_KEEP_MS && wall >= at) this.refUsed.delete(ref);
    const openItems = this.items.filter((i) => i.e.state === "waiting" || i.e.state === "not_confirmed");
    const open = new Set(openItems.flatMap((i) => (i.pending === null ? [i.e.ref] : [i.e.ref, i.pending.ref])));
    for (let n = 0; n < 0xffff; n += 1) {
      const ref = this.nextRef;
      this.nextRef = ref === 0xffff ? 1 : ref + 1;
      if (!open.has(ref) && !this.refUsed.has(ref)) {
        this.refUsed.set(ref, wall);
        return ref;
      }
    }
    throw new TextError("queue_full");
  }

  private current(): Item | undefined {
    return this.items.find((i) => i.active && i.e.state === "waiting");
  }

  private pump(out: TextEffect[]): void {
    for (const it of this.items) if (it.e.state === "waiting" && !it.active && this.acc - it.queuedAcc > LATE_MS) this.drop(it, "too_late", out);
    if (!this.up || this.current() !== undefined) return;
    const next = this.items.find((i) => i.e.state === "waiting" && !i.active);
    if (next === undefined) return;
    next.active = true;
    if (next.pending !== null) {
      next.e.ref = next.pending.ref;
      next.frames = next.pending.frames;
      next.pending = null;
      out.push({ type: "entry", entry: copy(next.e) });
    }
    this.send1(next, out);
  }

  private send1(it: Item, out: TextEffect[]): void {
    it.sends += 1;
    if (it.sends === 1) Object.assign(it, { firstAcc: this.acc, backs: this.backs });
    it.lastSend = this.clock.now();
    it.retryAt = null;
    this.refUsed.set(it.e.ref, this.opts.now());
    for (const frame of it.frames) out.push({ type: "send", frame });
  }

  /**
   * The only way to send a text again. `unanswered`: the last send got no answer. Refused (settled) when 3 sends are used up or
   * the node no longer knows the text (window over) while a send may be on air. When every send was refused by an ERROR,
   * a repeat after the window is safe with a new reference.
   */
  private repeat(it: Item, unanswered: boolean, why: string, out: TextEffect[]): void {
    const unans = unanswered || it.unanswered;
    const over = this.over(it);
    if (it.sends >= SENDS_MAX || (over && unans)) {
      this.settle(it, unans ? "not_confirmed" : "not_sent", why, out);
      return;
    }
    it.unanswered = unans;
    if (over) {
      try {
        const ref = this.takeRef();
        it.frames = this.build(ref, it.e.priority, it.e.dst, it.e.text);
        it.e.ref = ref;
        Object.assign(it, { firstAcc: this.acc, backs: this.backs });
        out.push({ type: "entry", entry: copy(it.e) });
      } catch (err) {
        if (!(err instanceof TextError)) throw err;
        this.settle(it, "not_sent", err.reason, out);
        return;
      }
    }
    this.send1(it, out);
  }

  private settle(it: Item, state: "sent" | "not_sent" | "not_confirmed", reason: string | null, out: TextEffect[]): void {
    it.e.state = state;
    it.e.reason = reason;
    it.retryAt = null;
    it.active = false;
    it.pending = null;
    out.push({ type: "entry", entry: copy(it.e) });
  }

  /** A text that never went out in this round ends: "not_sent", or what it was before the retry that waited. */
  private drop(it: Item, reason: string, out: TextEffect[]): void {
    this.settle(it, it.pending?.before ?? "not_sent", reason, out);
  }

  private onSent(ref: number, result: number, parts: number, msgId: number, out: TextEffect[]): void {
    const it = this.findOpen(ref);
    if (it === undefined) return;
    if (result !== 0) {
      if (it.e.state === "waiting" && it.active) this.fail(it, String(result), out);
    } else {
      it.e.msgId = msgId;
      this.settle(it, "sent", null, out);
      out.push({ type: "sent", entry: copy(it.e), msgId, parts });
    }
    this.pump(out);
  }

  private onError(ref: number, reason: number, out: TextEffect[]): void {
    const it = this.current();
    if (it === undefined || it.e.ref !== ref) return;
    if (it.sends >= SENDS_MAX || (reason !== ERR_BAD_FRAME && reason !== ERR_BUSY)) this.fail(it, String(reason), out);
    else if (reason === ERR_BUSY) it.retryAt = this.clock.now() + BUSY_MS;
    else if (this.up) this.repeat(it, false, String(reason), out);
    else it.retryAt = this.clock.now();
    this.pump(out);
  }

  private fail(it: Item, reason: string, out: TextEffect[]): void {
    this.settle(it, it.unanswered ? "not_confirmed" : "not_sent", reason, out);
  }

  /** The active text, a retry that waits (by its old reference), or a text shown as "not_confirmed". The newest one wins. */
  private findOpen(ref: number): Item | undefined {
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      const it = this.items[i] as Item;
      if (it.e.ref !== ref) continue;
      if (it.e.state === "not_confirmed" || (it.e.state === "waiting" && (it.active || it.pending !== null))) return it;
    }
    return undefined;
  }
}
