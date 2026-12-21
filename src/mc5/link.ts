// Codec for the 0x4D link between the app and a MeshCom node (contract: docs/mc5/mc5-app-api.md).
// App to node frame: length (whole frame), 0x4D, operation 0x01..0x7F, fields.
// Node to app frame: 0x4D, length (whole frame), operation 0x81..0xFF, fields.
// Integers are little endian. Pure functions, no I/O, no logging: texts, names and proof bodies are
// untrusted and never leave this module except in the returned objects. Data fields are always copies.
import { Kind } from "./types";
import type { Direction, ListenMode, NodeFrame, Priority, XferState } from "./types";

export const LINK_TYPE = 0x4d;
export const MAX_FRAME = 244;
export const MAX_BLOCK = 180;
export const MAX_NAME_BYTES = 40;
export const HAVE_MAP_BYTES = 32;
export const KEY_BODY_BYTES = 101;
export const PROOF_BODY_MIN = 73 + 12;
export const PROOF_BODY_MAX = 73 + 12 * 10;
export const DIGEST_BYTES = 8;
export const MAX_DEST_TEXT = 15;
export const MAX_DEST_XFER = 12;
export const LIMITS: Readonly<Record<Kind, number>> = { [Kind.image]: 25_000, [Kind.voice]: 9_000, [Kind.file]: 25_000 };

const HEADER = 3;
const U16_MAX = 0xffff;
const INDEX_MAX = 254;
const STR8_MAX = 255;
const MAX_PIECES = 128;

export const Op = {
  query: 0x01, sendText: 0x02, txStart: 0x03, txData: 0x04, cancel: 0x05, rxAck: 0x06, rxDone: 0x07,
  proofTx: 0x08, keyTx: 0x09, rxHave: 0x0a,
  state: 0x81, sent: 0x82, txNeed: 0x83, txState: 0x84, rxOffer: 0x85, rxData: 0x86, rxState: 0x87,
  proofRx: 0x88, keyRx: 0x89, error: 0x8a,
} as const;

/** A value the contract forbids (builders) or a damaged node frame (parser). */
export class LinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkError";
  }
}

// ---------------------------------------------------------------- app to node

const encoder = new TextEncoder();

/** UTF-8 of `value`; a lone surrogate is refused (TextEncoder would silently write U+FFFD). */
function utf8(value: string, what: string): Uint8Array {
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = value.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i += 1;
      else throw new LinkError(`${what} is not valid text`);
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      throw new LinkError(`${what} is not valid text`);
    }
  }
  return encoder.encode(value);
}

function u16(value: number, what: string): number[] {
  if (!Number.isInteger(value) || value < 0 || value > U16_MAX) throw new LinkError(`${what} out of range`);
  return [value & 0xff, value >>> 8];
}

function xidBytes(value: number): number[] {
  if (!Number.isInteger(value) || value < 1 || value > U16_MAX) throw new LinkError("transfer number must be 1..65535");
  return [value & 0xff, value >>> 8];
}

function u8(value: number, what: string, max = 0xff): number {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new LinkError(`${what} out of range`);
  return value;
}

function indexByte(value: number): number {
  return u8(value, "block index", INDEX_MAX);
}

function u32(value: number, what: string): number[] {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new LinkError(`${what} out of range`);
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
}

function str8(raw: Uint8Array): number[] {
  if (raw.length > STR8_MAX) throw new LinkError("string too long");
  return [raw.length, ...Array.from(raw)];
}

function frame(op: number, head: number[], tail: Uint8Array | null): Uint8Array {
  const total = HEADER + head.length + (tail ? tail.length : 0);
  if (total > MAX_FRAME) throw new LinkError("frame longer than 244 bytes");
  const out = new Uint8Array(total);
  out[0] = total;
  out[1] = LINK_TYPE;
  out[2] = op;
  out.set(head, HEADER);
  if (tail) out.set(tail, HEADER + head.length);
  return out;
}

function checkName(name: string): Uint8Array {
  const raw = utf8(name, "name");
  if (raw.length > MAX_NAME_BYTES) throw new LinkError("name longer than 40 bytes");
  for (let i = 0; i < name.length; i += 1) {
    const c = name.charCodeAt(i);
    if (c === 0x2f || c === 0x5c || c < 0x20 || (c >= 0x7f && c <= 0x9f)) {
      throw new LinkError("name has a slash, backslash or control character");
    }
  }
  return raw;
}

function checkDestCallsign(dest: string): Uint8Array {
  const raw = utf8(dest, "destination");
  if (raw.length === 0 || raw.length > MAX_DEST_XFER) throw new LinkError("destination empty or longer than 12 bytes");
  let plain = dest !== "*" && !/^[0-9]+$/.test(dest);
  for (let i = 0; i < dest.length; i += 1) {
    const c = dest.charCodeAt(i);
    if (c <= 0x20 || c === 0x7f) plain = false;
  }
  if (!plain) throw new LinkError("a transfer goes to one callsign only");
  return raw;
}

export function buildQuery(): Uint8Array {
  return frame(Op.query, [], null);
}

export function buildSendText(
  ref: number, priority: Priority, dest: string, text: string | Uint8Array, textMax: number,
): Uint8Array[] {
  const raw = typeof text === "string" ? utf8(text, "text") : text;
  if (raw.length === 0) throw new LinkError("text is empty");
  if (raw.length > textMax) throw new LinkError("text longer than the node accepts");
  const destRaw = utf8(dest, "destination");
  if (destRaw.length === 0 || destRaw.length > MAX_DEST_TEXT) throw new LinkError("destination empty or longer than 15 bytes");
  for (let i = 0; i < dest.length; i += 1) {
    const c = dest.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) throw new LinkError("destination has a control character");
  }
  const refBytes = u16(ref, "reference");
  const prio = u8(priority, "priority", 2);
  const room = MAX_FRAME - (HEADER + 2 + 1 + 1 + destRaw.length + 1);
  const count = Math.ceil(raw.length / room);
  if (count > MAX_PIECES) throw new LinkError("text needs more than 128 pieces");
  const pieces: Uint8Array[] = [];
  for (let i = 0; i < count; i += 1) {
    const more = i < count - 1 ? 1 : 0;
    const chunk = raw.slice(i * room, (i + 1) * room);
    pieces.push(frame(Op.sendText, [...refBytes, prio, ...str8(destRaw), (i << 1) | more], chunk));
  }
  return pieces;
}

export function buildTxStart(p: {
  xid: number; kind: Kind; format: number; size: number; digest: Uint8Array; dest: string; name: string;
}): Uint8Array {
  const limit = LIMITS[p.kind] as number | undefined;
  if (limit === undefined) throw new LinkError("unknown kind");
  if (!Number.isInteger(p.size) || p.size < 1 || p.size > limit) throw new LinkError("size out of range for this kind");
  if (p.digest.length !== DIGEST_BYTES) throw new LinkError("digest must be 8 bytes");
  const head = [
    ...xidBytes(p.xid), p.kind, u8(p.format, "format"), ...u32(p.size, "size"), ...Array.from(p.digest),
    ...str8(checkDestCallsign(p.dest)), ...str8(checkName(p.name)),
  ];
  return frame(Op.txStart, head, null);
}

export function buildTxData(xid: number, index: number, data: Uint8Array): Uint8Array {
  if (data.length < 1 || data.length > MAX_BLOCK) throw new LinkError("block must have 1 to 180 bytes");
  return frame(Op.txData, [...xidBytes(xid), indexByte(index)], data);
}

export function buildCancel(xid: number, direction: Direction): Uint8Array {
  return frame(Op.cancel, [...xidBytes(xid), u8(direction, "direction", 1)], null);
}

export function buildRxAck(xid: number, index: number): Uint8Array {
  return frame(Op.rxAck, [...xidBytes(xid), indexByte(index)], null);
}

export function buildRxHave(xid: number, map: Uint8Array): Uint8Array {
  if (map.length !== HAVE_MAP_BYTES) throw new LinkError("map must be 32 bytes");
  return frame(Op.rxHave, xidBytes(xid), map);
}

export function buildRxDone(xid: number, digestOk: boolean): Uint8Array {
  return frame(Op.rxDone, [...xidBytes(xid), digestOk ? 0 : 1], null);
}

export function buildProofTx(ref: number, body: Uint8Array): Uint8Array {
  if (body.length < PROOF_BODY_MIN || body.length > PROOF_BODY_MAX) throw new LinkError("proof body must have 85 to 193 bytes");
  return frame(Op.proofTx, u16(ref, "reference"), body);
}

export function buildKeyTx(ref: number, body: Uint8Array): Uint8Array {
  if (body.length !== KEY_BODY_BYTES) throw new LinkError("key body must be 101 bytes");
  return frame(Op.keyTx, u16(ref, "reference"), body);
}

// ---------------------------------------------------------------- node to app

// ignoreBOM: a leading U+FEFF is part of the text (the default would drop it silently).
const strictDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Bounds-checked cursor over the fields of one frame. */
class Reader {
  private pos = 0;

  constructor(private readonly buf: Uint8Array) {}

  take(n: number): Uint8Array {
    const end = this.pos + n;
    if (end > this.buf.length) throw new LinkError("frame too short");
    const chunk = this.buf.slice(this.pos, end);
    this.pos = end;
    return chunk;
  }

  u8(): number {
    if (this.pos >= this.buf.length) throw new LinkError("frame too short");
    const v = this.buf[this.pos];
    this.pos += 1;
    return v;
  }

  u16(): number {
    const lo = this.u8();
    return lo | (this.u8() << 8);
  }

  u32(): number {
    const b = this.take(4);
    return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  }

  text(): string {
    const raw = this.take(this.u8());
    if (raw.includes(0)) throw new LinkError("text has a zero byte");
    try {
      return strictDecoder.decode(raw);
    } catch {
      throw new LinkError("text is not UTF-8");
    }
  }

  rest(): Uint8Array {
    return this.take(this.buf.length - this.pos);
  }
}

function knownState(v: number): XferState | null {
  return v >= 1 && v <= 6 ? (v as XferState) : null;
}

function knownKind(v: number): Kind | null {
  return v === Kind.image || v === Kind.voice || v === Kind.file ? v : null;
}

function parseState(r: Reader): NodeFrame {
  const apiVersion = r.u8();
  const listen = r.u8();
  if (listen !== 4 && listen !== 5) throw new LinkError("listen mode unknown");
  return {
    op: "state", apiVersion, listen: listen as ListenMode, features: r.u32(), blockLength: r.u8(), textMax: r.u16(),
    imageLimit: r.u32(), voiceLimit: r.u32(), fileLimit: r.u32(), txXid: r.u16(), rxXid: r.u16(), call: r.text(),
  };
}

function parseProgress(r: Reader, op: "txState" | "rxState"): NodeFrame | null {
  const xid = r.u16();
  const state = knownState(r.u8());
  const reason = r.u8();
  const done = r.u8();
  const total = r.u8();
  return state === null ? null : { op, xid, state, reason, done, total };
}

function parseRxOffer(r: Reader): NodeFrame | null {
  const xid = r.u16();
  const sender = r.text();
  const kind = knownKind(r.u8());
  const format = r.u8();
  const size = r.u32();
  const blockLength = r.u8();
  const digest = r.take(DIGEST_BYTES);
  const name = r.text();
  return kind === null ? null : { op: "rxOffer", xid, sender, kind, format, size, blockLength, digest, name };
}

/**
 * Parse one node to app frame. null: not a 0x4D frame, or an operation, state or kind this version
 * does not know (ignore it). LinkError: a 0x4D frame that is shorter than it says or has a bad field.
 */
export function parseNodeFrame(data: Uint8Array): NodeFrame | null {
  if (data.length === 0 || data[0] !== LINK_TYPE) return null;
  if (data.length < HEADER || data[1] < HEADER || data[1] > data.length) throw new LinkError("bad frame length");
  const r = new Reader(data.slice(HEADER, data[1]));
  switch (data[2]) {
    case Op.state: return parseState(r);
    case Op.sent: return { op: "sent", ref: r.u16(), result: r.u8(), parts: r.u8(), msgId: r.u32() };
    case Op.txNeed: return { op: "txNeed", xid: r.u16(), index: r.u8(), count: r.u8() };
    case Op.txState: return parseProgress(r, "txState");
    case Op.rxOffer: return parseRxOffer(r);
    case Op.rxData: return { op: "rxData", xid: r.u16(), index: r.u8(), data: r.rest() };
    case Op.rxState: return parseProgress(r, "rxState");
    case Op.proofRx: return { op: "proofRx", sender: r.text(), body: r.rest() };
    case Op.keyRx: return { op: "keyRx", sender: r.text(), body: r.rest() };
    case Op.error: return { op: "error", operation: r.u8(), ref: r.u16(), reason: r.u8() };
    default: return null;
  }
}
