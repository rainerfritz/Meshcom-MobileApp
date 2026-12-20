// MeshCom 5 app API: shared types and the interfaces between the modules in src/mc5, src/audio and the UI.
// Contract: docs/mc5/mc5-app-api.md. This file holds no logic, so every module can be tested on its own.

export const Kind = { image: 1, voice: 2, file: 3 } as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

export const Format = { other: 0, jpeg: 1, webp: 2, avif: 3, png: 4, codec2_1200: 16, codec2_700c: 17, opus: 18 } as const;

export const XferState = { accepted: 1, inProgress: 2, done: 3, refused: 4, cancelled: 5, failed: 6 } as const;
export type XferState = (typeof XferState)[keyof typeof XferState];

export const Reason = {
  none: 0, noApp: 1, busy: 2, tooBig: 3, blocked: 4, digestWrong: 5, timeout: 6, stoppedByUser: 7, noWay: 8,
  notMc5: 9, badFrame: 10, unknownTransfer: 11, tooOften: 12,
  otherNode: 100, // not of the node: the app talks to another node now
} as const;

export const Feature = { prio: 1, proof: 2, image: 4, voice: 8, file: 16 } as const;

export type Priority = 0 | 1 | 2; // normal, EMCOM, EMCOM urgent
export type Direction = 0 | 1; // outgoing, incoming
export type ListenMode = 4 | 5;

// ---- frames from the node (src/mc5/link.ts parses them) ----

export interface StateFrame {
  op: "state"; apiVersion: number; listen: ListenMode; features: number; blockLength: number; textMax: number;
  imageLimit: number; voiceLimit: number; fileLimit: number; txXid: number; rxXid: number; call: string;
}
export interface SentFrame { op: "sent"; ref: number; result: number; parts: number; msgId: number }
export interface TxNeedFrame { op: "txNeed"; xid: number; index: number; count: number }
export interface TxStateFrame { op: "txState"; xid: number; state: XferState; reason: number; done: number; total: number }
export interface RxOfferFrame {
  op: "rxOffer"; xid: number; sender: string; kind: Kind; format: number; size: number; blockLength: number;
  digest: Uint8Array; name: string;
}
export interface RxDataFrame { op: "rxData"; xid: number; index: number; data: Uint8Array }
export interface RxStateFrame { op: "rxState"; xid: number; state: XferState; reason: number; done: number; total: number }
export interface ProofRxFrame { op: "proofRx"; sender: string; body: Uint8Array }
export interface KeyRxFrame { op: "keyRx"; sender: string; body: Uint8Array }
export interface ErrorFrame { op: "error"; operation: number; ref: number; reason: number }

export type NodeFrame =
  | StateFrame | SentFrame | TxNeedFrame | TxStateFrame | RxOfferFrame | RxDataFrame | RxStateFrame
  | ProofRxFrame | KeyRxFrame | ErrorFrame;

// ---- transfers (src/mc5/transfer.ts) ----

export interface ObjectKey { sender: string; xid: number; digestHex: string }
export interface ObjectMeta { kind: Kind; format: number; size: number; blockLength: number; name: string }

export type TransferStateName =
  | "waiting" | "accepted" | "in_progress" | "done" | "refused" | "cancelled" | "failed";

export interface TransferProgress {
  direction: Direction; xid: number; peer: string; state: TransferStateName; reason: number;
  done: number; total: number; meta: ObjectMeta | null;
}

export type TransferEffect =
  | { type: "send"; frame: Uint8Array }
  | { type: "progress"; progress: TransferProgress }
  | { type: "stored"; objectId: number; key: ObjectKey; meta: ObjectMeta };

// Storage of incoming blocks. put() resolves only when the block is durable: RX_ACK goes out after it.
export interface BlockStore {
  // 32 byte map of the blocks already stored; null = refuse (limit per sender or storage full)
  open(key: ObjectKey, meta: ObjectMeta): Promise<Uint8Array | null>;
  put(key: ObjectKey, index: number, data: Uint8Array): Promise<void>;
  // checks size and digest, returns the id of the finished object; null = digest wrong, part removed
  finish(key: ObjectKey): Promise<number | null>;
  drop(key: ObjectKey): Promise<void>;
}

// Numbers used for outgoing transfers in the last 10 minutes, kept across an app restart
export interface XidStore {
  recent(sinceMs: number): Promise<number[]>;
  add(xid: number, atMs: number): Promise<void>;
}

// ---- storage (src/DBservices/Mc5Db.ts) ----

export type SentState = "waiting" | "done" | "refused" | "cancelled" | "failed";

export interface StoredObject {
  id: number; direction: Direction; peer: string; ownCall: string; kind: Kind; format: number; name: string;
  size: number; at: number; // ms
  seen: boolean;
  state: SentState; reason: number; // of the transfer; incoming objects are always "done"
}

export type TextState = "waiting" | "sent" | "not_sent" | "not_confirmed";

export interface TextEntry {
  id: number; ref: number; state: TextState; reason: string | null; dst: string; text: string;
  priority: Priority; sign: boolean; at: number; // ms
  msgId: number | null;
}

// ---- signature (src/mc5/proof.ts, keyService.ts, proofService.ts) ----

export interface KeyPair { seed: Uint8Array; publicKey: Uint8Array }
export interface ProofItem { msgId: number; hash: Uint8Array } // msgId with bits 10 and 11 cleared
export interface Proof { keyNumber: Uint8Array; utc: number; items: ProofItem[]; signature: Uint8Array }
export interface KeyBody { flags: number; created: number; publicKey: Uint8Array; signature: Uint8Array }

export type ProofStateName = "not_signed" | "signed_unknown" | "confirmed" | "wrong_key";
/** The evidence at one chat row, as it is stored. What it means is worked out from the keys when it is shown (judge.ts). */
export interface ProofMark {
  // msgId with bits 10 and 11 cleared, hashHex: rowHash() of the chat row it stands at (one mark per part of a long text)
  call: string; msgId: number; hashHex: string;
  state: "signed" | "signed_own" | "not_signed"; // by radio; by this phone; by this phone, but the proof did not go out
  old: boolean; // the proof was old when it came
  keyHex: string; // public key that signed (one mark per key and row), "" for the marks of this phone
  at: number; // time of the chat row, ms
}
/** "signed": by this phone. */
export interface ShownMark { call: string; state: ProofStateName | "signed"; old: boolean }

export interface KeyInfo { call: string; fingerprint: string; keyHex: string; created: number; confirmed: boolean; revoked: boolean }

// Text of a 0x40 frame exactly as received, strict UTF-8. Never taken from the database.
export interface RawText {
  msgId: number; sender: string; dest: string; text: string; // text with marker, part number and {123 still in it
  at?: number | null; // time the node gives, ms; the chat row gets the same
}

// ---- session (src/mc5/session.ts) ----

export interface Mc5Status {
  available: boolean; // STATE seen and listen mode 5
  listen: ListenMode | null;
  features: number;
  blockLength: number; textMax: number; imageLimit: number; voiceLimit: number; fileLimit: number;
  call: string;
}

export type SendFrame = (frame: Uint8Array) => Promise<boolean>; // false: surely not sent
