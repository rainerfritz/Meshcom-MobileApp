// Types of the MeshCom 5 session (session.ts). No logic here but the error class; everything the session needs from the
// outside is injected through these interfaces, so it runs without React, the store or a Capacitor plugin.
import type {
  ErrorFrame, KeyRxFrame, Kind, Mc5Status, ObjectKey, ObjectMeta, Priority, ProofRxFrame, RawText, SendFrame,
  TextEntry, TransferProgress, TransferStateName, BlockStore, XidStore,
} from "./types";

/** Reasons of this file ("ended": the transfer ended while it was being stored, nothing was sent). Errors of the text and transfer logic keep their own classes (TextError, TransferError). */
export type Mc5ErrorReason = "not_connected" | "not_available" | "feature_missing" | "too_big" | "ended";

export class Mc5Error extends Error {
  constructor(readonly reason: Mc5ErrorReason) {
    super(`MeshCom 5 refused: ${reason}`);
    this.name = "Mc5Error";
  }
}

/** Log levels as in syslog: 3 error, 4 warning, 6 info, 7 debug. Names and texts that came by radio are never logged. */
export type LogLevel = 3 | 4 | 6 | 7;

export interface Mc5Events {
  status(s: Mc5Status): void;
  transfer(p: TransferProgress, objectId: number | null): void;
  stored(e: { objectId: number; key: ObjectKey; meta: ObjectMeta }): void;
  text(e: TextEntry): void;
  log(level: number, msg: string): void;
}

/** For the signature (a later wave). Every hook may throw or reject: the session logs it and goes on. */
export interface Mc5Hooks {
  rawText?(raw: RawText): void;
  sent?(entry: TextEntry, msgId: number, parts: number): void;
  proof?(frame: ProofRxFrame): void;
  key?(frame: KeyRxFrame): void;
  error?(frame: ErrorFrame): void;
  /** A frame sendFrame() took that was not written to the node; `tried`: not surely. */
  lost?(operation: number, ref: number, tried: boolean): void;
  linkUp?(): void;
  tick?(): void;
}

export interface Mc5TextStore {
  save(entry: TextEntry): Promise<void>;
  load(): Promise<TextEntry[]>;
  remove(id: number): Promise<void>;
}

export interface Mc5ObjectStore {
  addSent(o: { xid: number; peer: string; ownCall: string; meta: ObjectMeta; data: Uint8Array }): Promise<number>;
  setSentState(id: number, state: TransferStateName, reason: number): Promise<void>;
  /** After an app start: a sent object that was still running is "failed" (its data is not resumed). Optional: Mc5Db may do it itself. */
  failRunning?(): Promise<void>;
}

export interface Mc5SessionDeps {
  send: SendFrame;
  blocks: BlockStore;
  xids: XidStore;
  texts: Mc5TextStore;
  objects: Mc5ObjectStore;
  isBlocked(call: string): boolean;
  now(): number;
  sha256(data: Uint8Array): Uint8Array;
  random(): number;
  events: Mc5Events;
  hooks?: Mc5Hooks;
}

export interface SendTextParams { text: string; dst: string; priority: Priority; sign: boolean }
export interface StartObjectParams { dest: string; kind: Kind; format: number; name: string; data: Uint8Array }
