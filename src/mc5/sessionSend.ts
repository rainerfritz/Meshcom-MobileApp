// Texts of the session: the TextSender, its database and its events. Every change of a text is saved (one at a time, in
// order); a failing or slow database is logged and never stops sending. Texts that came by radio are not touched here.
// Copies of a text that wait in the send queue are dropped (by reference) before its frames are pushed again and when its
// entry is settled, removed or retried: a text that was removed or settled is never sent after that. Settled texts are
// forgotten (sender, shown, saved) after KEEP_MS, as the database does, from the tick, at most once per SWEEP_MS.
import { guarded, reasonOf, safe } from "./sessionGuard";
import type { Log } from "./sessionGuard";
import { refOfFrame } from "./sessionQueue";
import type { Mc5Events, Mc5Hooks, Mc5TextStore, SendTextParams } from "./sessionTypes";
import { TextSender } from "./textSender";
import type { TextEffect } from "./textSender";
import type { NodeFrame, TextEntry } from "./types";

export const KEEP_MS = 3 * 86_400_000;
export const SWEEP_MS = 3_600_000;

const entryKey = (e: TextEntry): string => [e.id, e.ref, e.state, e.reason, e.msgId, e.at, e.sign, e.priority].join("|");

export interface TextPipeOptions {
  sender: TextSender;
  store: Mc5TextStore;
  events: Pick<Mc5Events, "text">;
  hooks: Mc5Hooks;
  log: Log;
  /** The pieces of one text, to the send queue. */
  push(frames: Uint8Array[]): void;
  /** The waiting pieces of the text with this reference leave the send queue. */
  dropRef(ref: number): void;
  now(): number;
}

export class TextPipe {
  private readonly shown = new Map<number, string>(); // id -> key of the entry last shown
  private readonly saved = new Map<number, string>();
  private readonly refs = new Map<number, number>(); // id -> reference of the entry last shown
  private sweptAt: number | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly o: TextPipeOptions) {}

  /** After an app start: texts from the database. A text that was "waiting" is "not_confirmed" now (TextSender.restore). */
  async load(): Promise<void> {
    const read = (async () => this.restored(await this.o.store.load()))(); // also when the answer comes late
    try {
      await guarded(() => read);
    } catch (e) {
      this.o.log(4, `texts not loaded: ${reasonOf(e)}`);
      read.catch(() => undefined);
    }
  }

  private restored(list: TextEntry[]): void {
    for (const old of list) this.saved.set(old.id, entryKey(old));
    this.o.sender.restore(list);
    for (const e of this.o.sender.entries()) this.change(e);
  }

  /** Throws TextError. */
  send(p: SendTextParams, textMax: number): TextEntry {
    const { entry, effects } = this.o.sender.send(p, { textMax });
    this.change(entry);
    this.apply(effects);
    return entry;
  }

  retry(id: number): void {
    const effects = this.o.sender.retry(id); // throws TextError: nothing changed then
    const old = this.refs.get(id);
    if (old !== undefined) this.o.dropRef(old);
    this.apply(effects);
  }

  remove(id: number): void {
    const ref = this.refs.get(id);
    if (ref !== undefined) this.o.dropRef(ref);
    this.apply(this.o.sender.remove(id));
    this.forget(id);
    this.queue(() => this.o.store.remove(id), "text not removed");
  }

  onFrame(frame: NodeFrame): void {
    this.apply(this.o.sender.onFrame(frame));
  }

  tick(): void {
    this.apply(this.o.sender.tick());
    this.sweep();
  }

  /** The node is another one: nothing that waited may go to it. */
  nodeChanged(): void {
    this.apply(this.o.sender.nodeChanged());
  }

  /** The limit of the node, with each STATE. */
  setTextMax(n: number): void {
    this.o.sender.setTextMax(n);
  }

  private forget(id: number): void {
    this.shown.delete(id);
    this.saved.delete(id);
    this.refs.delete(id);
  }

  /** Settled texts older than KEEP_MS are no longer kept in memory (the database prunes its rows itself). */
  private sweep(): void {
    const now = this.o.now();
    if (this.sweptAt !== null && now >= this.sweptAt && now - this.sweptAt < SWEEP_MS) return;
    this.sweptAt = now;
    for (const e of this.o.sender.entries()) {
      if (e.state === "waiting" || now - e.at < KEEP_MS) continue;
      this.o.sender.remove(e.id);
      this.forget(e.id);
    }
  }

  linkLost(): void {
    this.o.sender.linkLost();
  }

  linkUp(): void {
    this.apply(this.o.sender.linkUp());
  }

  apply(effects: TextEffect[]): void {
    let group: Uint8Array[] = [];
    const flush = (): void => {
      if (group.length > 0) {
        this.o.dropRef(refOfFrame(group[0] as Uint8Array)); // an older copy of the same text must not go out twice
        this.o.push(group);
      }
      group = [];
    };
    for (const e of effects) {
      if (e.type === "send") group.push(e.frame);
      else if (e.type === "entry") this.change(e.entry);
      else {
        flush();
        this.change(e.entry);
        safe(this.o.log, "hook sent", () => this.o.hooks.sent?.(e.entry, e.msgId, e.parts));
      }
    }
    flush();
  }

  /** An entry that changed: event once per change, and saved. */
  private change(e: TextEntry): void {
    const before = this.refs.get(e.id);
    if (before !== undefined && before !== e.ref) this.o.dropRef(before); // a new reference: the old copies are void
    if (e.state !== "waiting") this.o.dropRef(e.ref);
    this.refs.set(e.id, e.ref);
    const key = entryKey(e);
    if (this.shown.get(e.id) !== key) {
      this.shown.set(e.id, key);
      safe(this.o.log, "event text", () => this.o.events.text({ ...e }));
    }
    if (this.saved.get(e.id) !== key) {
      this.saved.set(e.id, key);
      const copy = { ...e };
      this.queue(() => this.o.store.save(copy), "text not saved");
    }
  }

  private queue(job: () => Promise<void>, what: string): void {
    this.chain = this.chain.then(() => guarded(job)).catch((e: unknown) => this.o.log(4, `${what}: ${reasonOf(e)}`));
  }
}
