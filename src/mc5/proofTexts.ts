// Text side of the MeshCom 5 signature: parts of long texts, echoes of own texts, batches of proofs.
// Contract: docs/mc5/mc5-app-api.md ("EMCOM signature"). Port of MCProxy service_text.py (Assembler, OwnTexts, ProofBatch).
// Pure: the clock is injected (milliseconds that nobody sets), no I/O, no logging. Every text here comes from the radio.
import { messageHash, toHex } from "./proof";
import { parseText } from "./rawText";
import { rowHash } from "./rowHash";
import { isNodeCut } from "./splitRule";
import type { CutRule } from "./splitRule";
import type { Priority, ProofItem, RawText } from "./types";

export const WINDOW_MS = 30 * 60_000;
export const COUNTER_MASK = 0x3ff;
export const COUNTER_MODULUS = 1000; // the firmware counts 0 to 999
export const MAX_GROUPS = 200;
export const MAX_PER_PROOF = 10;
export const BATCH_DELAY_MS = 60_000;
export const ECHO_WAIT_MS = 10 * 60_000; // after SENT; later no signature
export const IDLE_MS = 60 * 60_000; // an expected text that was never sent
export const HELD_ECHOES = 50;
export const HELD_ECHO_MS = 120_000; // longer than the repeats (50 s) that fetch a lost SENT
export const MAX_PENDING = 100;

/** One chat row: the id of the part, rowHash(dest, raw text of the part) and the time the node gave. */
export interface Row { msgId: number; hashHex: string; at: number | null }

export interface WholeText {
  call: string; dest: string; msgId: number; priority: Priority; text: string; parts: number;
  rows: Row[]; // one per part
}

const VARIANTS_MAX = 4;
const TRIES_MAX = 64; // texts one new part can make
const WHOLE_MAX = 2000;

interface Part { msgId: number; priority: Priority; text: string; row: Row }
interface Group { since: number; parts: Map<number, Part[]> } // at most VARIANTS_MAX texts per part, see add()

const mod = (a: number, n: number): number => ((a % n) + n) % n;

function join(call: string, dest: string, parts: Part[]): WholeText {
  const first = parts[0] as Part;
  return { call, dest, msgId: first.msgId, priority: first.priority, text: parts.map((x) => x.text).join(""), parts: parts.length, rows: parts.map((x) => x.row) };
}

/**
 * Collects the parts of long texts in any order. A retry copy (bits 10 and 11 of the id changed) is the same part and gives
 * nothing new. Anybody can send a part in the name of another station: a group stays after it was complete, and the first
 * and the newest texts of each part are kept, so a forged part does not use up the genuine text. add() gives the text of the
 * first and the one of the newest parts; find() looks through the others for the one a signature names.
 */
export class Assembler {
  private readonly groups = new Map<string, Group>(); // insertion order = age
  private readonly whole = new Map<string, { at: number; dest: string; parts: Part[] }>(); // sender and message hash -> text

  /** `genuine`: could one node have cut a text into these parts? */
  constructor(private readonly steady: () => number, private readonly genuine: CutRule = isNodeCut) {}

  private expire(): number {
    const now = this.steady();
    for (const [key, g] of this.groups) {
      if (now - g.since <= WINDOW_MS) break;
      this.groups.delete(key);
    }
    return now;
  }

  add(raw: RawText): WholeText[] {
    const p = parseText(raw.text);
    const call = raw.sender.toUpperCase();
    const row: Row = { msgId: raw.msgId, hashHex: rowHash(raw.dest, raw.text), at: raw.at ?? null };
    if (p.total === 1) {
      return [{ call, dest: raw.dest, msgId: raw.msgId, priority: p.priority, text: p.text, parts: 1, rows: [row] }];
    }
    const now = this.expire();
    const key = `${call}\u0000${raw.dest}\u0000${p.total}\u0000${mod((raw.msgId & COUNTER_MASK) - (p.part - 1), COUNTER_MODULUS)}`;
    let group = this.groups.get(key);
    if (group === undefined) {
      group = { since: now, parts: new Map() };
      this.groups.set(key, group);
      while (this.groups.size > MAX_GROUPS) this.groups.delete(this.groups.keys().next().value as string);
    }
    const have = group.parts.get(p.part) ?? [];
    if (have.some((x) => x.row.hashHex === row.hashHex && x.msgId >>> 12 === raw.msgId >>> 12)) return [];
    const mine: Part = { msgId: raw.msgId, priority: p.priority, text: p.text, row };
    group.parts.set(p.part, have.length === 0 ? [mine] : [have[0] as Part, ...have.slice(1).slice(2 - VARIANTS_MAX), mine]);
    if (group.parts.size < p.total) return [];
    this.index(call, raw.dest, group, p.part, p.total, mine);
    const out: WholeText[] = [];
    for (const newest of [false, true]) {
      const all: Part[] = [];
      for (let k = 1; k <= p.total; k++) {
        const c = group.parts.get(k) as Part[];
        all.push(k === p.part ? mine : c[newest ? c.length - 1 : 0] as Part);
      }
      if (!this.genuine(all, call, raw.dest)) continue;
      const w = join(call, raw.dest, all);
      if (!out.some((o) => o.text === w.text && o.priority === w.priority && o.msgId === w.msgId)) out.push(w);
    }
    return out;
  }

  clear(): void {
    this.groups.clear();
    this.whole.clear();
  }

  /** The text of `call` with this message hash, out of all kept parts. */
  find(call: string, hash: Uint8Array): WholeText | null {
    const w = this.whole.get(`${call}\u0000${toHex(hash)}`);
    return w === undefined || this.steady() - w.at > WINDOW_MS ? null : join(call, w.dest, w.parts);
  }

  /** Every text the new part makes with the kept others, by its hash. Worked out once here: looking one up costs nothing,
   *  whatever a flood of forged parts and proofs asks for. */
  private index(call: string, dest: string, group: Group, part: number, total: number, mine: Part): void {
    const of = (k: number): Part[] => (k === part ? [mine] : group.parts.get(k) as Part[]);
    const at: number[] = new Array<number>(total).fill(0); // which text of each part, counted up like a number
    for (let tries = 0; tries < TRIES_MAX; tries++) {
      const parts = at.map((v, k) => of(k + 1)[v] as Part);
      if (this.genuine(parts, call, dest)) {
        const w = join(call, dest, parts);
        this.whole.set(`${call}\u0000${toHex(messageHash(call, w.msgId, w.priority, dest, w.text))}`, { at: this.steady(), dest, parts });
      }
      let k = 0;
      while (k < total && (at[k] as number) + 1 >= of(k + 1).length) at[k++] = 0;
      if (k === total) break;
      at[k] = (at[k] as number) + 1;
    }
    while (this.whole.size > WHOLE_MAX) this.whole.delete(this.whole.keys().next().value as string);
  }
}

/** What an own text was when it was sent; the echo must be this text. */
export interface Want { priority: Priority; dst: string; text: string }

interface Pending { created: number; sentAt: number | null; sentId: number; parts: number; want: Want }

const lastOf = (dest: string): string => {
  const last = dest.slice(dest.lastIndexOf(",") + 1).toUpperCase();
  return last === "*" ? "" : last;
};
/** The only changes the node makes: "{" of a personal message becomes "(", a line end a space. Words must stay as written. */
const sameId = (a: number, b: number): boolean => ((a ^ b) & 0xfffff3ff) === 0;
const asOnAir = (s: string): string => s.replace(/\{/g, "(").replace(/\s/gu, " ").trim();

/**
 * Texts sent with a signature: SENT and the echo of every part come in any order. Matched by the id from SENT, and the echo must
 * be what we sent (priority, destination, every word): anybody can send a frame with our callsign.
 */
export class OwnTexts {
  private readonly pending = new Map<number, Pending>();
  private echoes: { at: number; msg: WholeText }[] = [];

  constructor(private readonly steady: () => number) {}

  expect(ref: number, want: Want): void {
    this.pending.delete(ref);
    this.pending.set(ref, { created: this.steady(), sentAt: null, sentId: 0, parts: 0, want: { priority: want.priority, dst: lastOf(want.dst), text: asOnAir(want.text) } });
    while (this.pending.size > MAX_PENDING) this.pending.delete(this.pending.keys().next().value as number);
  }

  forget(ref: number): void {
    this.pending.delete(ref);
  }

  has(ref: number): boolean {
    return this.pending.has(ref);
  }

  /** The number of texts that went out but whose echo never came; they get no signature. */
  expire(): number {
    const now = this.steady();
    let lost = 0;
    for (const [ref, p] of this.pending) {
      if (p.sentAt !== null ? now - p.sentAt > ECHO_WAIT_MS : now - p.created > IDLE_MS) {
        this.pending.delete(ref);
        if (p.sentAt !== null) lost++;
      }
    }
    this.echoes = this.echoes.filter((e) => now - e.at <= HELD_ECHO_MS);
    return lost;
  }

  onSent(ref: number, msgId: number, parts: number): WholeText | null {
    const p = this.pending.get(ref);
    if (p === undefined) return null;
    p.sentAt = this.steady();
    p.sentId = msgId;
    p.parts = parts;
    return this.match(ref, p);
  }

  onEcho(msg: WholeText): WholeText | null {
    this.echoes.push({ at: this.steady(), msg });
    if (this.echoes.length > HELD_ECHOES) this.echoes.splice(0, this.echoes.length - HELD_ECHOES);
    for (const [ref, p] of this.pending) {
      const found = this.match(ref, p);
      if (found !== null) return found;
    }
    return null;
  }

  private match(ref: number, p: Pending): WholeText | null {
    if (p.sentAt === null) return null;
    for (let i = 0; i < this.echoes.length; i++) {
      const m = (this.echoes[i] as { msg: WholeText }).msg;
      if (m.parts !== p.parts || !sameId(m.msgId, p.sentId)) continue;
      if (m.priority !== p.want.priority || lastOf(m.dest) !== p.want.dst || asOnAir(m.text) !== p.want.text) continue; // not our words: stays held
      this.echoes.splice(i, 1);
      this.pending.delete(ref);
      return m;
    }
    return null;
  }
}

/** A signed own message waiting for its proof, with the rows that show it. */
export interface Signed { call: string; item: ProofItem; rows: Row[] }

/** Up to 10 signed messages wait for one proof: sent at once for EMCOM, else at 10 or after 60 s. */
export class ProofBatch {
  private items: Signed[] = [];
  private since = 0;

  constructor(private readonly steady: () => number) {}

  get size(): number {
    return this.items.length;
  }

  /** true: the batch is to be sent now. */
  add(s: Signed, atOnce: boolean): boolean {
    if (this.items.length === 0) this.since = this.steady();
    this.items.push(s);
    return atOnce || this.items.length >= MAX_PER_PROOF;
  }

  due(): boolean {
    return this.items.length > 0 && this.steady() - this.since >= BATCH_DELAY_MS;
  }

  /** At most 10, all of the callsign of the first (a proof is signed for one callsign). */
  take(): Signed[] {
    const call = (this.items[0] as Signed | undefined)?.call;
    const out: Signed[] = [];
    const rest: Signed[] = [];
    for (const s of this.items) (s.call === call && out.length < MAX_PER_PROOF ? out : rest).push(s);
    this.items = rest;
    if (rest.length > 0) this.since = this.steady();
    return out;
  }
}
