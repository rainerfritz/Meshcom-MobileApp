import { parseTextFrame } from "../hooks/frames/textFrame";
import { parseTextHeader } from "../hooks/frames/textHeader";
import type { FrameContext } from "../hooks/frames/context";
import { parseRawText } from "./rawText";
import { markKey, rowHash } from "./rowHash";

const frame = (body: string): Uint8Array => {
  const b = new TextEncoder().encode(body);
  return new Uint8Array([0x40, 58, 0x2a, 0x0c, 0x01, 0x00, 0x24, ...b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
};
const both = (body: string, own: string): [string, string] => {
  const raw = frame(body);
  const msg = new DataView(raw.buffer);
  const header = parseTextHeader(msg, raw.length, 58);
  const row = parseTextFrame({ msg, msg_len: raw.length, now_timestamp: 1, time: "", nodeCallRef: { current: own } } as unknown as FrameContext, header, 1);
  const text = parseRawText(raw);
  if (!row || !text) throw new Error("not parsed");
  return [rowHash(row.toCall, row.msgTXT), rowHash(text.dest, text.text)];
};

describe("rowHash", () => {
  it.each([
    ["to everybody", "DK5EN-1>*:[EMCOM] Wasser läuft 'ab'"],
    ["over a route", "DK5EN-1,OE1KFR-2>OE1KFR-1,262:(1/2) hello"],
    ["own personal message", "DK5EN-1>DL1ABC-2:hello{123"],
    ["received personal message", "DL1ABC-2>DK5EN-1:hello{123"],
  ])("is the same for the raw frame and for the stored row: %s", (_, body) => {
    const [row, raw] = both(body, "DK5EN-1");
    expect(row).toBe(raw);
  });

  it("the row and the raw text carry the same time of the node", () => {
    const sec = Math.floor(Date.now() / 1000) - 3600;
    const raw = frame("DL1ABC-2>*:hello");
    new DataView(raw.buffer).setUint32(raw.length - 5, sec);
    const msg = new DataView(raw.buffer);
    const row = parseTextFrame({ msg, msg_len: raw.length, now_timestamp: 1, time: "", nodeCallRef: { current: "DK5EN-1" } } as unknown as FrameContext, parseTextHeader(msg, raw.length, 58), 1);
    expect(row?.timestamp).toBe(sec * 1000);
    expect(parseRawText(raw)?.at).toBe(sec * 1000);
  });

  it("an ending that the signature covers belongs to the text", () => {
    expect(rowHash("DL1ABC", "pay 5{1")).not.toBe(rowHash("DL1ABC", "pay 5{2"));
    expect(rowHash("DL1ABC", "pay{12345")).not.toBe(rowHash("DL1ABC", "pay"));
    expect(rowHash("DL1ABC", "pay{123")).toBe(rowHash("DL1ABC", "pay"));
  });

  it("another text or another destination is another row", () => {
    const h = rowHash("*", "hello");
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(rowHash("*", "hello!")).not.toBe(h);
    expect(rowHash("262", "hello")).not.toBe(h);
    expect(rowHash("*", "[EMCOM] hello")).not.toBe(h);
  });

  it("the key ignores the two bits a repeated message changes", () => {
    expect(markKey("dk5en-1", 0x00010c2a, "aa")).toBe(markKey("DK5EN-1", 0x0001002a, "aa"));
  });
});
