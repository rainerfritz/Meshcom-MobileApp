// Raw text of 0x40 frames: the frames and hashes are the ones the MCProxy service (raw_text.py, proof.message_hash) makes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messageHash, toHex } from "./proof";
import { parseRawText, parseText, stripEmcom } from "./rawText";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined); // parseTextHeader logs every frame
});
afterEach(() => vi.restoreAllMocks());

const fromHex = (h: string): Uint8Array => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
const bytes = (s: string): number[] => Array.from(new TextEncoder().encode(s));
const u32le = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

/** [0x40, sep, id, flags, route, sep, payload, 0, trailer]: what the node delivers. */
function frame40(route: string, payload: number[], o: { sep?: number; id?: number; flags?: number; trailer?: number[] } = {}): Uint8Array {
  const sep = o.sep ?? 58;
  return Uint8Array.from([
    0x40, sep, ...u32le(o.id ?? 0x2a001000), o.flags ?? 0x03, ...bytes(route), sep, ...payload, 0, ...(o.trailer ?? [43, 3, 41, 43, 0x61, 0, 0]),
  ]);
}

// frames from MCProxy scripts/mc5_fake_scenarios.py chat_frame, with raw_text_message and proof.message_hash of the parsed text
const PROXY = [
  { hex: "403a0010002a03444b35454e2d39383e2a3a5b454d434f4d5d2028312f32292048616c6c6f2057656c74207b313233002b030b65292b61000000000000",
    id: 0x2a001000, dest: "*", text: "[EMCOM] (1/2) Hallo Welt {123", prio: 1, hashed: "Hallo Welt ", hash: "bdc9e5e40a5ffd32" },
  { hex: "403a0020002a03444b35454e2d39383e444c314142432d313a5b454d434f4d215d204272c3bc636b65206765737065727274207b303435002b030f97292b61000000000000",
    id: 0x2a002000, dest: "DL1ABC-1", text: "[EMCOM!] Br\u00fccke gesperrt {045", prio: 2, hashed: "Br\u00fccke gesperrt ", hash: "c0c8fae9cfbe09bc" },
  { hex: "403a0030002a03444b35454e2d39383e3236323a747261696c696e6720737061636520002b030972292b61000000000000",
    id: 0x2a003000, dest: "262", text: "trailing space ", prio: 0, hashed: "trailing space ", hash: "f404ae94a38fa922" },
  { hex: "403a0040002a03444b35454e2d39383e2a3aefbbbf424f4d2074657874002b030898292b61000000000000",
    id: 0x2a004000, dest: "*", text: "\ufeffBOM text", prio: 0, hashed: "\ufeffBOM text", hash: "698bb3e6b086cf68" },
];

describe("the frames of the MCProxy fake node", () => {
  for (const c of PROXY) {
    it(`${c.dest}: same text and same message hash as the service`, () => {
      const raw = parseRawText(fromHex(c.hex));
      expect(raw).toMatchObject({ msgId: c.id, sender: "DK5EN-98", dest: c.dest, text: c.text });
      const { priority, text: body } = parseText((raw as { text: string }).text);
      expect(priority).toBe(c.prio);
      expect(body).toBe(c.hashed);
      expect(toHex(messageHash("DK5EN-98", c.id, priority, c.dest, body))).toBe(c.hash);
    });
  }
});

describe("parseRawText", () => {
  it("keeps the space at the end of a part that was cut at a space, marker, part number and ending", () => {
    const raw = parseRawText(frame40("DK5EN-98>*", bytes("[EMCOM] (2/3) one two {007")));
    expect(raw?.text).toBe("[EMCOM] (2/3) one two {007");
    expect(parseRawText(frame40("DK5EN-98>*", bytes("(1/2) cut at a space ")))?.text).toBe("(1/2) cut at a space ");
  });

  it("sender is the first callsign of the path, destination exactly as in the frame, as McApp hashes it", () => {
    expect(parseRawText(frame40("OE1KFR-7,DB0XYZ-1>OE1KFR-2", bytes("hi")))).toMatchObject({ sender: "OE1KFR-7", dest: "OE1KFR-2" });
    expect(parseRawText(frame40("OE1KFR-7>OE1KFR-1,9", bytes("hi")))).toMatchObject({ sender: "OE1KFR-7", dest: "OE1KFR-1,9" });
    expect(parseRawText(frame40("OE1KFR-7>OE1KFR-1,*", bytes("hi")))).toMatchObject({ dest: "OE1KFR-1,*" });
  });

  it("the text ends at the first zero byte; the footer is not text", () => {
    expect(parseRawText(frame40("A>*", bytes("abc"), { trailer: [0x68, 0x69, 0, 0x41] }))?.text).toBe("abc");
  });

  it("a mode 4 node delivers the same frame: other flags, no time tag, no footer", () => {
    const a = parseRawText(frame40("DK5EN-98>*", bytes("same"), { flags: 0x05, trailer: [10, 3, 0x15, 0xd5] }));
    const b = parseRawText(frame40("DK5EN-98>*", bytes("same"), { flags: 0x03, trailer: [] }));
    expect(a).toEqual(b);
    expect(b?.text).toBe("same");
  });

  it("the message id is unsigned and little endian", () => {
    expect(parseRawText(frame40("A>*", bytes("x"), { id: 0xfffff3ff }))?.msgId).toBe(0xfffff3ff);
  });

  it("no text: acks, positions, telemetry", () => {
    expect(parseRawText(Uint8Array.from([0x40, 0x41, 1, 0, 0, 0, 1, 0]))).toBeNull();
    expect(parseRawText(frame40("OE1KFR-4>*", bytes("4814.28N/01619.00E#"), { sep: 33 }))).toBeNull();
    // McApp signs and checks texts of every form: what the chat hides may still be signed
    for (const t of ["--info answer", "{CET}2026-01-01", "[I2C-1] 0x3C"]) expect(parseRawText(frame40("OE1KFR-4>DK5EN-9", bytes(t)))?.text).toBe(t);
    expect(parseRawText(frame40("OE1KFR-4>100001", bytes("12345678:T#1")))).toBeNull();
    expect(parseRawText(frame40("OE1KFR-4>*", bytes("12345678:T#1")))?.text).toBe("12345678:T#1");
  });

  it("strict UTF-8: a damaged byte gives null, never a replacement character", () => {
    expect(parseRawText(frame40("A>*", [0x68, 0xc3, 0x28, 0x69]))).toBeNull();
    expect(parseRawText(frame40("A>*", [0xff, 0xfe]))).toBeNull();
    expect(parseRawText(frame40("A>*", [0xed, 0xa0, 0x80]))).toBeNull(); // a surrogate
  });

  it("broken frames give null and never throw", () => {
    const good = frame40("DK5EN-98>*", bytes("hello"));
    const cases: Uint8Array[] = [
      new Uint8Array(0), Uint8Array.from([0x40]), Uint8Array.from([0x40, 58]), Uint8Array.from([0x40, 58, 1, 0, 0, 0, 5]),
      Uint8Array.from([0x40, 58, 1, 0, 0, 0, 5, ...bytes("OE1KFR"), 0]), // no > in the path
      Uint8Array.from([0x40, 58, 1, 0, 0, 0, 5, ...bytes("OE1KFR-4>*"), 0]), // no separator
      Uint8Array.from([0x40, 58, 1, 0, 0, 0, 5, ...bytes("OE1KFR-4>*:abc")]), // no terminator
      Uint8Array.from([0x40, 58, 1, 0, 0, 0, 5, ...bytes(">*:abc"), 0]), // no sender
      Uint8Array.from([0x44, 58, ...good.subarray(2)]), Uint8Array.from({ length: 300 }, () => 0x3e),
      Uint8Array.from({ length: 300 }, () => 0x2c), good.subarray(0, 12),
    ];
    for (const c of cases) expect(parseRawText(c)).toBeNull();
  });

  it("a frame inside a bigger buffer (byteOffset) reads the same", () => {
    const f = frame40("DK5EN-98>*", bytes("offset"));
    const big = new Uint8Array(f.length + 10);
    big.set(f, 5);
    expect(parseRawText(big.subarray(5, 5 + f.length))).toEqual(parseRawText(f));
  });

  it("without a separator behind the path there is no text, also when the parser guesses a place for it", () => {
    const f = frame40("DK5EN-98>*", bytes("hello"));
    f[f.indexOf(58, 7)] = 59;
    expect(parseRawText(f)).toBeNull();
  });

  it("random garbage never throws", () => {
    let seed = 12345;
    const next = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
    for (let i = 0; i < 2000; i += 1) {
      const f = Uint8Array.from({ length: next() % 80 }, () => [0x3a, 0x3e, 0x2c, 0x00, 0x40, next() & 0xff][next() % 6] as number);
      if (f.length > 1) { f[0] = 0x40; f[1] = 58; }
      expect(() => parseRawText(f)).not.toThrow();
    }
  });
});

describe("stripEmcom", () => {
  it("takes the marker at the very start", () => {
    expect(stripEmcom("[EMCOM] help")).toEqual({ priority: 1, text: "help" });
    expect(stripEmcom("[EMCOM!] help now")).toEqual({ priority: 2, text: "help now" });
  });

  it("leaves everything else alone", () => {
    for (const t of ["hello", " [EMCOM] x", "[EMCOM]x", "[emcom] x", "x [EMCOM] y", "[EMCOM] ", "[EMCOM!] ", ""]) {
      expect(stripEmcom(t)).toEqual({ priority: 0, text: t });
    }
  });

  it("takes the marker once", () => {
    expect(stripEmcom("[EMCOM] [EMCOM!] x")).toEqual({ priority: 1, text: "[EMCOM!] x" });
  });
});

describe("parseText: the cases of MCProxy parse_text", () => {
  const CASES: [string, number, number, number, string][] = [
    ["hello", 0, 1, 1, "hello"],
    ["[EMCOM] (2/3) one two {007", 1, 2, 3, "one two "],
    ["[EMCOM!] (1/2) x", 2, 1, 2, "x"],
    ["[EMCOM] {123", 0, 1, 1, "[EMCOM] "], // the ending goes first, then nothing is left behind the marker
    ["(1/2) {123", 0, 1, 1, "(1/2) "],
    ["(3/2) x", 0, 1, 1, "(3/2) x"],
    ["(1/1) x", 0, 1, 1, "(1/1) x"],
    ["(1/17) x", 0, 1, 1, "(1/17) x"],
    ["(16/16) x", 0, 16, 16, "x"],
    ["(0/2) x", 0, 1, 1, "(0/2) x"],
    ["(1/2) (2/2) x", 0, 1, 2, "(2/2) x"],
    ["a {123 b", 0, 1, 1, "a {123 b"],
    ["a{123\n", 0, 1, 1, "a"],
    ["a{12", 0, 1, 1, "a{12"],
    ["", 0, 1, 1, ""],
  ];
  it.each(CASES)("%j", (msg, priority, part, total, text) => {
    expect(parseText(msg)).toEqual({ priority, part, total, text });
  });
});
