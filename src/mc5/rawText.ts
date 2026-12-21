// The raw text of a 0x40 text frame for the signature (contract: "EMCOM signature"). The hash of a signed message covers the
// text exactly as the sender wrote it; the chat code cleans the text for display (and decodes it leniently), so the signature
// code gets its own copy: strict UTF-8, marker, part number and the {123 ending still in it. Never stored, shown or logged.
// Reference: MCProxy src/mcapp/mc5/raw_text.py.
import { parseTextHeader } from "../hooks/frames/textHeader";
import type { Priority, RawText } from "./types";

const TYPE_TEXT = 58; // ':'
const MSG_HEADER = 7; // 0x40, type, id (4 bytes, little endian), flags
const ID_AT = 2;
const SEP_BYTE = 58;
const GT_BYTE = 62;
const TELE_DEST = "100001";
const TELE_TEXT = /^[^\n]{8}:T#/u; // telemetry to the pseudo group, no message

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }); // ignoreBOM: the BOM stays in the text

/** The text of a 0x40 text frame as the node delivers it, or null for anything else. Never throws. */
export function parseRawText(frame: Uint8Array): RawText | null {
  try {
    return parse(frame);
  } catch {
    return null; // a frame that does not parse is not ours
  }
}

function parse(frame: Uint8Array): RawText | null {
  if (frame.length <= MSG_HEADER + 2 || frame[0] !== 0x40 || frame[1] !== TYPE_TEXT) return null; // 0x41 acks, '!' positions, rest
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const header = parseTextHeader(view, frame.length, TYPE_TEXT);
  const sender = header.from_callsign_;
  const start = header.text_offset;
  // the separator must really be there: parseTextHeader guesses an offset when it finds none
  if (sender === "" || start <= MSG_HEADER || start > frame.length || frame[start - 1] !== SEP_BYTE) return null;
  const arrow = frame.indexOf(GT_BYTE, MSG_HEADER);
  if (arrow < 0 || arrow >= start - 1) return null;
  const end = frame.indexOf(0, start);
  if (end < 0) return null;
  const text = decoder.decode(frame.subarray(start, end));
  // the bytes of the frame, not to_callsign_ (which keeps only the last part of a path): both ends hash the same string
  const dest = decoder.decode(frame.subarray(arrow + 1, start - 1));
  if (dest === "") return null;
  if (dest === TELE_DEST && TELE_TEXT.test(text)) return null;
  return { msgId: view.getUint32(ID_AT, true), sender, dest, text, at: header.timestamp_node === 0 ? null : header.timestamp_node };
}

const MARKERS: readonly (readonly [string, Priority])[] = [["[EMCOM!] ", 2], ["[EMCOM] ", 1]];
const ACK_RE = /\{[0-9]{3}\n?$/; // "$" of Python also matches before a last line end
const PART_RE = /^\(([1-9][0-9]?)\/([1-9][0-9]?)\) /;
const PARTS_MIN = 2;
const PARTS_MAX = 16;

export interface ParsedText { priority: Priority; part: number; total: number; text: string }

/** The text as it is signed: ACK ending, marker and part number taken off once each, in this order; a marker or a part number
 *  only when text stays behind it. The same as parse_text in MCProxy service_text.py: both ends must hash the same string. */
export function parseText(msg: string): ParsedText {
  const ack = msg.search(ACK_RE);
  const { priority, text } = stripEmcom(ack < 0 ? msg : msg.slice(0, ack));
  const m = PART_RE.exec(text);
  if (m !== null && text.length > m[0].length) {
    const part = Number(m[1]);
    const total = Number(m[2]);
    if (total >= PARTS_MIN && total <= PARTS_MAX && part <= total) return { priority, part, total, text: text.slice(m[0].length) };
  }
  return { priority, part: 1, total: 1, text };
}

/** "[EMCOM] " and "[EMCOM!] " at the very start; the marker alone, with nothing behind it, is a text. */
export function stripEmcom(text: string): { priority: Priority; text: string } {
  for (const [marker, priority] of MARKERS) {
    if (text.startsWith(marker) && text.length > marker.length) return { priority, text: text.slice(marker.length) };
  }
  return { priority: 0, text };
}
