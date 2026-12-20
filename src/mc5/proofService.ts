// Signature service of the app: signs own texts (proofs to the node) and gives every message its mark.
// Contract: docs/mc5/mc5-app-api.md ("EMCOM signature"). Port of MCProxy service_proofs.py. Every frame method is
// synchronous and never throws; database writes go through one chain, a failure is logged and the mark is shown all the same.
import { Op, buildProofTx } from "./link";
import { buildProofBody, maskId, messageHash, toHex } from "./proof";
import type { ProofBook } from "./proofBook";
import { Assembler, OwnTexts, ProofBatch } from "./proofTexts";
import type { Row, Signed, WholeText } from "./proofTexts";
import type { Piece } from "./splitRule";
import type { Mc5Marks } from "../DBservices/mc5/marks";
import { Reason } from "./types";
import type { ErrorFrame, KeyPair, ProofItem, ProofMark, ProofRxFrame, RawText, TextEntry } from "./types";

const REASON_TIMEOUT = 6;
const REASON_BAD = 10;
const SENDS_MAX = 3;
const RETRY_MS = 10_000;
const GIVE_UP_MS = 10 * 60_000;
const LOST_MS = 5_000; // a proof queued so shortly before the link broke counts as not sent
const SENT_REFS_MAX = 64;
const FAILED_MAX = 10;
const FAILED_KEEP_MS = 30 * 60_000;
const SHOWN_MAX = 500;
const ROWS_MAX = 64; // of one message
const FOLLOW_MS = 30 * 60_000;

export interface ProofServiceDeps {
  book: ProofBook; marks: Pick<Mc5Marks, "upsert" | "recent">;
  pair(): KeyPair | null;
  genuine?: (pieces: readonly Piece[]) => boolean; // tests only: other rule for the cuts of long texts
  node(): { call: string; canSign: boolean };
  send(frame: Uint8Array): boolean; // false: not queued
  ref(): number;
  now(): number; steady(): number; // ms; now: wall clock
  mark(m: ProofMark, force: boolean): void; // one mark for one chat row; like the database, the consumer keeps a better one unless `force`
  notice(reason: number, count: number): void; // own messages that were to be signed go without a signature
  log(level: number, msg: string): void;
}

interface Job {
  call: string; items: ProofItem[]; rows: Row[]; at: number; since: number; sends: number; nextAt: number; queuedAt: number;
  marked: boolean; // the rows show "signed"
}
interface Shown { call: string; id: number; hash: Uint8Array; rows: Row[]; received: number; at: number; told: Map<string, boolean> } // told: key that signed -> its proof was old

const shownKey = (call: string, id: number, hash: Uint8Array): string => `${call}\u0000${id}\u0000${toHex(hash)}`;

export class ProofService {
  private readonly asm: Assembler;
  private readonly own: OwnTexts;
  private readonly batch: ProofBatch;
  private readonly shown = new Map<string, Shown>(); // insertion order = arrival order
  private waiting: Job[] = [];
  private readonly sentRefs = new Map<number, Job>();
  private failed: { job: Job; at: number }[] = [];
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly d: ProofServiceDeps) {
    this.asm = new Assembler(d.steady, d.genuine);
    this.own = new OwnTexts(d.steady);
    this.batch = new ProofBatch(d.steady);
  }

  async load(): Promise<void> {
    try {
      for (const m of (await this.d.marks.recent()).reverse()) this.show(m, false); // oldest first: the store lets the first one go
    } catch (e) {
      this.warn("marks not loaded", e);
    }
  }

  expect(entry: TextEntry): void {
    if (!entry.sign) return;
    this.guard(() => this.own.expect(entry.ref, { priority: entry.priority, dst: entry.dst, text: entry.text }));
  }

  /** "Clear Text Msgs": a message the node delivers again gets its mark again. */
  clear(): void {
    this.shown.clear();
    this.asm.clear();
  }

  /** The app goes to the background and may be ended there: what waits for more company goes now. */
  hurry(): void {
    this.guard(() => this.flush());
  }

  forget(ref: number): void {
    this.guard(() => this.own.forget(ref));
  }

  onSent(entry: TextEntry, msgId: number, parts: number): void {
    if (!entry.sign) return;
    this.guard(() => {
      if (!this.own.has(entry.ref)) this.expect(entry); // SENT came long after we had given up, or after an app start
      this.signedOrNot(this.own.onSent(entry.ref, msgId, parts));
    });
  }

  onRaw(raw: RawText): void {
    this.guard(() => {
      const mine = this.d.node().call.toUpperCase();
      for (const whole of this.asm.add(raw)) {
        if (mine !== "" && whole.call === mine) this.signedOrNot(this.own.onEcho(whole));
        else this.follow(whole);
      }
      if (raw.sender.toUpperCase() !== mine) this.joined(raw.sender.toUpperCase());
    });
  }

  onProof(f: ProofRxFrame): void {
    try {
      const call = f.sender.toUpperCase();
      if (!this.d.book.addProof(call, f.body)) return;
      this.joined(call);
      this.pass(call);
    } catch {
      // junk is dropped without a trace
    }
  }

  onError(f: ErrorFrame): boolean {
    if (f.operation !== Op.proofTx) return false;
    this.guard(() => {
      const job = this.sentRefs.get(f.ref);
      if (job === undefined) return;
      this.sentRefs.delete(f.ref);
      if (f.reason === REASON_TIMEOUT && job.sends < SENDS_MAX) this.dispatch(job);
      else this.fail(job, f.reason);
    });
    return true;
  }

  refresh(): void {
    this.guard(() => {
      for (const call of this.d.book.callers()) this.joined(call);
      this.pass();
    });
  }

  /** The node did not get a frame it was to get; `tried`: not surely, so it counts as a send. */
  onLost(ref: number, tried: boolean): void {
    this.guard(() => {
      const job = this.sentRefs.get(ref);
      if (job === undefined) return;
      this.sentRefs.delete(ref);
      this.again(job, tried);
    });
  }

  /** Whether resend() has something to send. */
  canResend(): boolean {
    const now = this.d.steady();
    return this.failed.some((f) => now - f.at <= FAILED_KEEP_MS);
  }

  resend(): boolean {
    const now = this.d.steady();
    this.failed = this.failed.filter((f) => now - f.at <= FAILED_KEEP_MS);
    const jobs = this.failed.map((f) => f.job);
    this.failed = [];
    for (const job of jobs) {
      job.sends = 0;
      job.since = now;
      job.nextAt = 0;
      this.guard(() => this.dispatch(job));
    }
    return jobs.length > 0;
  }

  linkLost(): void {
    this.guard(() => {
      const now = this.d.steady();
      for (const [ref, job] of Array.from(this.sentRefs)) {
        if (now - job.queuedAt > LOST_MS) continue; // the node has it; it can still refuse it after the reconnect
        this.sentRefs.delete(ref);
        this.again(job, true);
      }
    });
  }

  tick(): void {
    this.guard(() => {
      for (let i = this.own.expire(); i > 0; i--) this.d.notice(REASON_TIMEOUT, 1);
      if (this.batch.due()) this.flush();
      const now = this.d.steady();
      const jobs = this.waiting;
      this.waiting = [];
      for (const job of jobs) {
        if (now - job.since > GIVE_UP_MS) this.giveUp(job, REASON_TIMEOUT);
        else if (now < job.nextAt) this.waiting.push(job);
        else this.dispatch(job);
      }
      this.pass();
    });
  }

  // ---- own texts

  private signedOrNot(echo: WholeText | null): void {
    if (echo === null) return;
    let item: ProofItem;
    try {
      item = { msgId: maskId(echo.msgId), hash: messageHash(echo.call, echo.msgId, echo.priority, echo.dest, echo.text) };
    } catch {
      this.d.notice(REASON_TIMEOUT, 1);
      return;
    }
    if (this.batch.add({ call: echo.call, item, rows: echo.rows }, echo.priority !== 0)) this.flush();
  }

  private flush(): void {
    while (this.batch.size > 0) {
      const taken = this.batch.take();
      if (taken.length === 0) return;
      const job: Job = {
        call: (taken[0] as Signed).call, items: taken.map((t) => t.item), rows: taken.flatMap((t) => t.rows),
        at: this.d.now(), since: this.d.steady(), sends: 0, nextAt: 0, queuedAt: 0, marked: false,
      };
      this.dispatch(job);
    }
  }

  private dispatch(job: Job): void {
    const node = this.d.node();
    const pair = this.d.pair();
    if (pair === null || !node.canSign || node.call === "") return this.keep(job);
    if (node.call.toUpperCase() !== job.call) return this.giveUp(job, Reason.otherNode);
    let frame: Uint8Array;
    const ref = this.d.ref();
    try {
      frame = buildProofTx(ref, buildProofBody(pair, job.call, Math.floor(this.d.now() / 1000), job.items));
    } catch (e) {
      this.warn("proof not built", e);
      return this.giveUp(job, REASON_BAD);
    }
    let queued = false;
    try {
      queued = this.d.send(frame);
    } catch (e) {
      this.warn("proof not sent", e);
    }
    if (!queued) return this.keep(job);
    job.sends++;
    job.queuedAt = this.d.steady();
    this.sentRefs.set(ref, job);
    while (this.sentRefs.size > SENT_REFS_MAX) this.sentRefs.delete(this.sentRefs.keys().next().value as number);
    if (!job.marked) {
      job.marked = true;
      this.markRows(job, "signed_own");
    }
  }

  /** Not "signed" until it goes. The node takes 10 proofs in 10 minutes: what may have gone out is not sent without end. */
  private again(job: Job, tried: boolean): void {
    if (tried && job.sends >= SENDS_MAX) return this.fail(job, REASON_TIMEOUT);
    if (!tried) job.sends = Math.max(0, job.sends - 1);
    if (job.marked) this.unmark(job);
    job.nextAt = this.d.steady() + RETRY_MS;
    this.waiting.push(job);
  }

  private keep(job: Job): void {
    job.nextAt = this.d.steady() + RETRY_MS;
    this.waiting.push(job);
  }

  /** The proof will not go: the user is told, the rows keep no mark of a signature. */
  private giveUp(job: Job, reason: number): void {
    if (job.marked) this.unmark(job);
    this.d.notice(reason, job.items.length);
  }

  /** The node refused the proof: kept for resend(). */
  private fail(job: Job, reason: number): void {
    this.unmark(job);
    this.d.notice(reason, job.items.length);
    this.failed.push({ job, at: this.d.steady() });
    while (this.failed.length > FAILED_MAX) this.failed.shift();
  }

  private unmark(job: Job): void {
    job.marked = false;
    this.markRows(job, "not_signed");
  }

  private markRows(job: Job, state: "signed_own" | "not_signed"): void {
    for (const r of job.rows) {
      this.emit({ call: job.call, msgId: maskId(r.msgId), hashHex: r.hashHex, state, old: false, keyHex: "", at: r.at ?? job.at }, true);
    }
  }

  // ---- received texts

  /** Long texts with forged parts in between: the one a held proof names is looked for. */
  private joined(call: string): void {
    for (const item of this.d.book.signedItems(call)) {
      if (this.shown.has(shownKey(call, item.msgId, item.hash))) continue;
      const whole = this.asm.find(call, item.hash);
      if (whole !== null) this.follow(whole);
    }
  }

  private follow(whole: WholeText): void {
    const hash = messageHash(whole.call, whole.msgId, whole.priority, whole.dest, whole.text);
    this.d.book.addMessage(whole.call, whole.msgId, hash);
    const id = maskId(whole.msgId);
    const key = shownKey(whole.call, id, hash);
    let s = this.shown.get(key);
    if (s === undefined) {
      s = { call: whole.call, id, hash, rows: whole.rows.slice(), received: this.d.steady(), at: this.d.now(), told: new Map() };
      this.shown.set(key, s);
      while (this.shown.size > SHOWN_MAX) this.shown.delete(this.shown.keys().next().value as string);
    }
    // the same words in another cut: these rows show the signed text too
    const more = whole.rows.filter((r) => !(s as Shown).rows.some((x) => x.msgId === r.msgId && x.hashHex === r.hashHex));
    if (more.length > 0 && s.rows.length + more.length <= ROWS_MAX) {
      s.rows.push(...more);
      s.told.clear();
    }
    this.work(s);
  }

  /** The states of the messages shown (of one callsign, or all) are worked out again; only changes are published. */
  private pass(call?: string): void {
    const now = this.d.steady();
    for (const [key, s] of this.shown) {
      if (now - s.received > FOLLOW_MS) this.shown.delete(key);
      else if (call === undefined || s.call === call) this.work(s);
    }
  }

  private work(s: Shown): void {
    try {
      for (const k of this.d.book.signers(s.call, s.id, s.hash)) { // a proof that left the book takes no mark away
        if (s.told.get(k.publicKeyHex) === false || s.told.get(k.publicKeyHex) === k.old) continue;
        s.told.set(k.publicKeyHex, k.old);
        for (const r of s.rows) {
          this.emit({ call: s.call, msgId: maskId(r.msgId), hashHex: r.hashHex, state: "signed", old: k.old, keyHex: k.publicKeyHex, at: r.at ?? s.at }, false);
        }
      }
    } catch (e) {
      this.warn("state not worked out", e);
    }
  }

  // ---- marks and logs

  private show(m: ProofMark, force: boolean): void {
    try {
      this.d.mark(m, force);
    } catch (e) {
      this.warn("mark not shown", e);
    }
  }

  private emit(m: ProofMark, force: boolean): void {
    this.show(m, force);
    this.chain = this.chain
      .then(() => this.d.marks.upsert(m, force))
      .then(() => undefined, (e: unknown) => this.warn("mark not stored", e));
  }

  private guard(fn: () => void): void {
    try {
      fn();
    } catch (e) {
      this.warn("signature step failed", e);
    }
  }

  private warn(msg: string, e: unknown): void {
    try {
      this.d.log(4, `MeshCom 5 ${msg}: ${e instanceof Error ? e.name : "error"}`); // never the text of the error: it may hold radio data
    } catch {
      // a broken logger must not break the frame
    }
  }
}
