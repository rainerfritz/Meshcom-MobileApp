// The signature as one part: the book of keys and proofs, the key service and the proof service, wired to the hooks of the
// session. app.ts gives it the database, the place for the private key, the clock and the store.
import type { Mc5Keys } from "../DBservices/mc5/keys";
import type { Mc5Marks } from "../DBservices/mc5/marks";
import { KeyService } from "./keyService";
import type { KeysView, SecretBackend } from "./keyService";
import { ProofBook } from "./proofBook";
import { ProofService } from "./proofService";
import type { Mc5Hooks } from "./sessionTypes";
import { Op } from "./link";
import { Feature } from "./types";
import type { Mc5Status, ProofMark, TextEntry } from "./types";

export interface SignNotice { kind: "proof" | "key" | "revocation"; reason: number; count: number }

export interface SigningDeps {
  db: { keys: Pick<Mc5Keys, "put" | "remove" | "setConfirmed" | "list">; marks: Pick<Mc5Marks, "upsert" | "recent"> };
  secret: SecretBackend;
  status(): Mc5Status;
  send(frame: Uint8Array): boolean;
  now(): number;
  steady(): number; // ms of a clock nobody sets
  random(): number;
  keysChanged(v: KeysView): void;
  mark(m: ProofMark, force: boolean): void;
  notice(n: SignNotice): void;
  log(level: number, msg: string): void;
}

export class Signing {
  readonly keys: KeyService;
  readonly proofs: ProofService;
  private lastRef: number;

  constructor(d: SigningDeps) {
    this.lastRef = Math.floor(d.random() * 65_535);
    const book = new ProofBook(() => Math.floor(d.now() / 1000), () => d.steady() / 1000);
    const node = (): { call: string; canSign: boolean } => {
      const s = d.status();
      return { call: s.call, canSign: s.available && (s.features & Feature.proof) !== 0 };
    };
    const ref = (): number => { this.lastRef = this.lastRef % 65_535 + 1; return this.lastRef; };
    const shared = { book, node, ref, send: (f: Uint8Array) => d.send(f), now: () => d.now(), log: (l: number, m: string) => d.log(l, m) };
    this.proofs = new ProofService({
      ...shared, marks: d.db.marks, steady: () => d.steady(),
      pair: () => this.keys.signPair(),
      mark: (m, force) => d.mark(m, force),
      notice: (reason, count) => d.notice({ kind: "proof", reason, count }),
    });
    this.keys = new KeyService({
      ...shared, keys: d.db.keys, secret: d.secret,
      changed: (v) => d.keysChanged(v),
      trustChanged: () => this.proofs.refresh(),
      learned: () => this.proofs.refresh(),
      notice: (kind, reason) => d.notice({ kind, reason, count: 1 }),
    });
  }

  /** The stored marks are shown at once; the keys wait for the place of the private key. */
  async load(): Promise<void> {
    await Promise.all([this.proofs.load(), this.keys.load()]);
  }

  /** Every change of an own text: one that is to be signed is expected back as an echo. */
  text(e: TextEntry): void {
    if (e.sign && e.state === "waiting") this.proofs.expect(e);
    else if (e.sign && e.state === "not_sent") this.proofs.forget(e.ref); // "not_confirmed": SENT can still come
  }

  /** The app goes to the background. */
  hurry(): void {
    this.proofs.hurry();
  }

  hooks(): Mc5Hooks {
    return {
      rawText: (raw) => this.proofs.onRaw(raw),
      sent: (entry, msgId, parts) => this.proofs.onSent(entry, msgId, parts),
      proof: (f) => this.proofs.onProof(f),
      key: (f) => this.keys.onKey(f),
      error: (f) => { if (!this.keys.onError(f)) this.proofs.onError(f); },
      lost: (op, ref, tried) => { if (op === Op.keyTx) this.keys.onLost(ref); else this.proofs.onLost(ref, tried); },
      tick: () => { this.proofs.tick(); this.keys.tick(); },
    };
  }

  linkLost(): void {
    this.keys.linkLost();
    this.proofs.linkLost();
  }
}
