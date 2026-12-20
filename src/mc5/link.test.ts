import { describe, expect, it } from "vitest";
import vectorsText from "./testdata/vectors.txt?raw";
import {
  HAVE_MAP_BYTES, KEY_BODY_BYTES, LIMITS, LinkError, MAX_BLOCK, MAX_FRAME, MAX_NAME_BYTES, PROOF_BODY_MAX,
  PROOF_BODY_MIN, buildCancel, buildKeyTx, buildProofTx, buildQuery, buildRxAck, buildRxDone, buildRxHave,
  buildSendText, buildTxData, buildTxStart, parseNodeFrame,
} from "./link";
import { Kind } from "./types";
import type { Direction, NodeFrame, Priority } from "./types";

const fromHex = (h: string): Uint8Array => {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const toHex = (b: Uint8Array): string => Array.from(b, (x) => (x < 16 ? "0" : "") + x.toString(16)).join("");
const dec = new TextDecoder();
const enc = new TextEncoder();

interface Vector { dir: string; name: string; hex: string; fields: Map<string, string> }

const vectors: Vector[] = vectorsText
  .split("\n")
  .filter((l) => l.trim() !== "" && !l.startsWith("#"))
  .map((l) => {
    const [dir, name, hex, ...rest] = l.split(";");
    const fields = new Map<string, string>();
    for (const f of rest) fields.set(f.slice(0, f.indexOf("=")), f.slice(f.indexOf("=") + 1));
    return { dir, name, hex, fields };
  });

// "x..." is hex of bytes, anything else a plain value
const num = (v: Vector, k: string): number => Number(v.fields.get(k));
const bytes = (v: Vector, k: string): Uint8Array => fromHex((v.fields.get(k) ?? "").slice(1));
const str = (v: Vector, k: string): string => dec.decode(bytes(v, k));

function build(v: Vector): Uint8Array[] | string {
  switch (v.name) {
    case "QUERY": return v.hex.length === 6 ? [buildQuery()] : "filler bytes after the length are for the node to ignore";
    case "SEND_TEXT": {
      if (num(v, "more") === 1) return "continuation piece, covered by the splitting test";
      if (bytes(v, "data").length === 0) return "empty text is refused by the builder";
      return buildSendText(num(v, "ref"), num(v, "prio") as Priority, str(v, "dest"), bytes(v, "data"), 2400);
    }
    case "TX_START":
      return [buildTxStart({
        xid: num(v, "ref"), kind: num(v, "kind") as Kind, format: num(v, "format"), size: num(v, "size"),
        digest: bytes(v, "digest"), dest: str(v, "dest"), name: str(v, "name"),
      })];
    case "TX_DATA": return [buildTxData(num(v, "ref"), num(v, "index"), bytes(v, "data"))];
    case "CANCEL": return [buildCancel(num(v, "ref"), num(v, "dir") as Direction)];
    case "RX_ACK": return [buildRxAck(num(v, "ref"), num(v, "index"))];
    case "RX_DONE": return [buildRxDone(num(v, "ref"), num(v, "result") === 0)];
    case "PROOF_TX": return [buildProofTx(num(v, "ref"), bytes(v, "data"))];
    case "KEY_TX": return [buildKeyTx(num(v, "ref"), bytes(v, "data"))];
    case "RX_HAVE": return [buildRxHave(num(v, "ref"), bytes(v, "data"))];
    default: throw new Error(`vector ${v.name} has no case`);
  }
}

function expected(v: Vector): NodeFrame {
  switch (v.name) {
    case "STATE":
      return {
        op: "state", apiVersion: 1, listen: num(v, "listen") as 4 | 5, features: num(v, "features"), blockLength: 180,
        textMax: num(v, "textMax"), imageLimit: 25000, voiceLimit: 9000, fileLimit: 25000, txXid: num(v, "txXid"),
        rxXid: num(v, "rxXid"), call: str(v, "call"),
      };
    case "SENT": return { op: "sent", ref: num(v, "ref"), result: num(v, "result"), parts: num(v, "parts"), msgId: num(v, "id") };
    case "TX_NEED": return { op: "txNeed", xid: num(v, "xid"), index: num(v, "index"), count: num(v, "count") };
    case "TX_STATE":
      return { op: "txState", xid: num(v, "xid"), state: num(v, "state") as 1, reason: num(v, "reason"), done: num(v, "done"), total: num(v, "total") };
    case "RX_STATE":
      return { op: "rxState", xid: num(v, "xid"), state: num(v, "state") as 1, reason: num(v, "reason"), done: num(v, "done"), total: num(v, "total") };
    case "RX_OFFER":
      return {
        op: "rxOffer", xid: num(v, "xid"), sender: str(v, "from"), kind: num(v, "kind") as Kind, format: num(v, "format"),
        size: num(v, "size"), blockLength: num(v, "blockLen"), digest: bytes(v, "digest"), name: str(v, "name"),
      };
    case "RX_DATA": return { op: "rxData", xid: num(v, "xid"), index: num(v, "index"), data: bytes(v, "data") };
    case "PROOF_RX": return { op: "proofRx", sender: str(v, "from"), body: bytes(v, "data") };
    case "KEY_RX": return { op: "keyRx", sender: str(v, "from"), body: bytes(v, "data") };
    case "ERROR": return { op: "error", operation: num(v, "op"), ref: num(v, "ref"), reason: num(v, "reason") };
    default: throw new Error(`vector ${v.name} has no case`);
  }
}

function outcome(f: () => unknown): "ok" | "link" | "other" {
  try {
    f();
    return "ok";
  } catch (e) {
    return e instanceof LinkError ? "link" : "other";
  }
}

describe("vectors.txt", () => {
  it("checks every line, none silently skipped", () => {
    let built = 0;
    let parsed = 0;
    let badChecked = 0;
    const skipped: string[] = [];
    for (const v of vectors) {
      if (v.dir === "in") {
        const r = build(v);
        if (typeof r === "string") {
          skipped.push(`${v.name}: ${r}`);
        } else {
          expect(r.map(toHex)).toEqual([v.hex]);
          built += 1;
        }
      } else if (v.dir === "out") {
        expect(parseNodeFrame(fromHex(v.hex))).toEqual(expected(v));
        parsed += 1;
      } else if (v.dir === "bad") {
        // app to node frames the node refuses; the node parser must only return null or LinkError
        expect(outcome(() => parseNodeFrame(fromHex(v.hex)))).not.toBe("other");
        badChecked += 1;
      } else {
        throw new Error(`unknown direction ${v.dir}`);
      }
    }
    expect(built + skipped.length + parsed + badChecked).toBe(vectors.length);
    expect(vectors.length).toBe(49);
    expect(parsed).toBe(10);
    expect(badChecked).toBe(23);
    expect(built).toBe(12);
    expect(skipped).toHaveLength(4);
  });
});

describe("limits", () => {
  const digest = new Uint8Array(8);
  const tx = (o: Partial<Parameters<typeof buildTxStart>[0]> = {}): Uint8Array =>
    buildTxStart({ xid: 1, kind: Kind.image, format: 1, size: 1, digest, dest: "DK5EN-1", name: "a.jpg", ...o });

  it("exports the constants", () => {
    expect([MAX_FRAME, MAX_BLOCK, MAX_NAME_BYTES, HAVE_MAP_BYTES, KEY_BODY_BYTES, PROOF_BODY_MIN, PROOF_BODY_MAX])
      .toEqual([244, 180, 40, 32, 101, 85, 193]);
    expect(LIMITS).toEqual({ 1: 25000, 2: 9000, 3: 25000 });
  });

  it("TX_START", () => {
    expect(() => tx({ size: 25000 })).not.toThrow();
    expect(() => tx({ size: 25001 })).toThrow(LinkError);
    expect(() => tx({ size: 0 })).toThrow(LinkError);
    expect(() => tx({ kind: Kind.voice, size: 9001 })).toThrow(LinkError);
    expect(() => tx({ kind: 9 as Kind })).toThrow(LinkError);
    expect(() => tx({ xid: 0 })).toThrow(LinkError);
    expect(() => tx({ xid: 65536 })).toThrow(LinkError);
    expect(() => tx({ digest: new Uint8Array(7) })).toThrow(LinkError);
    expect(() => tx({ dest: "ABCDEFGHIJKL" })).not.toThrow();
    expect(() => tx({ dest: "ABCDEFGHIJKLM" })).toThrow(LinkError);
    for (const d of ["", "*", "262", "DK5 EN", "DK5\nEN"]) expect(() => tx({ dest: d })).toThrow(LinkError);
    expect(() => tx({ name: "x".repeat(40) })).not.toThrow();
    expect(() => tx({ name: "x".repeat(41) })).toThrow(LinkError);
    expect(() => tx({ name: "\u00fc".repeat(21) })).toThrow(LinkError);
    for (const n of ["a/b", "a\\b", "a\tb", "a\u0085b"]) expect(() => tx({ name: n })).toThrow(LinkError);
  });

  it("blocks, indexes, maps and bodies", () => {
    expect(() => buildTxData(1, 0, new Uint8Array(180))).not.toThrow();
    expect(() => buildTxData(1, 0, new Uint8Array(181))).toThrow(LinkError);
    expect(() => buildTxData(1, 0, new Uint8Array(0))).toThrow(LinkError);
    expect(() => buildTxData(1, 255, new Uint8Array(1))).toThrow(LinkError);
    expect(() => buildRxAck(1, 255)).toThrow(LinkError);
    expect(() => buildCancel(1, 2 as Direction)).toThrow(LinkError);
    expect(() => buildRxHave(1, new Uint8Array(31))).toThrow(LinkError);
    expect(() => buildProofTx(1, new Uint8Array(84))).toThrow(LinkError);
    expect(() => buildProofTx(1, new Uint8Array(85))).not.toThrow();
    expect(() => buildProofTx(1, new Uint8Array(193))).not.toThrow();
    expect(() => buildProofTx(1, new Uint8Array(194))).toThrow(LinkError);
    expect(() => buildKeyTx(1, new Uint8Array(100))).toThrow(LinkError);
    expect(() => buildKeyTx(65536, new Uint8Array(101))).toThrow(LinkError);
  });

  it("SEND_TEXT", () => {
    expect(() => buildSendText(1, 0, "*", "", 2400)).toThrow(LinkError);
    expect(() => buildSendText(1, 0, "*", "abc", 2)).toThrow(LinkError);
    expect(() => buildSendText(1, 0, "", "abc", 2400)).toThrow(LinkError);
    expect(() => buildSendText(1, 0, "A".repeat(15), "abc", 2400)).not.toThrow();
    expect(() => buildSendText(1, 0, "A".repeat(16), "abc", 2400)).toThrow(LinkError);
    expect(() => buildSendText(1, 3 as Priority, "*", "abc", 2400)).toThrow(LinkError);
    expect(() => buildSendText(65536, 0, "*", "abc", 2400)).toThrow(LinkError);
  });

  it("splits a long text into pieces 1, 3, 4 that join to the text, cut inside a character", () => {
    const text = enc.encode("\u00fc".repeat(300)); // 600 bytes, room per frame is 235 for "*"
    const pieces = buildSendText(7, 1, "*", text, 2400);
    expect(pieces).toHaveLength(3);
    const joined: number[] = [];
    pieces.forEach((p, i) => {
      expect(p.length).toBeLessThanOrEqual(MAX_FRAME);
      expect(p[0]).toBe(p.length);
      expect(p[7]).toBe(0x2a); // dest "*"
      expect(p[8]).toBe(i === 2 ? 4 : i === 0 ? 1 : 3);
      joined.push(...Array.from(p.slice(9)));
    });
    expect(joined).toEqual(Array.from(text));
  });

  it("reaches 11 pieces for 2400 bytes with the longest destination", () => {
    const pieces = buildSendText(1, 0, "A".repeat(15), new Uint8Array(2400).fill(97), 2400);
    expect(pieces.length).toBe(Math.ceil(2400 / (MAX_FRAME - 3 - 2 - 1 - 1 - 15 - 1)));
    expect(Math.max(...pieces.map((p) => p.length))).toBeLessThanOrEqual(MAX_FRAME);
  });
});

describe("integers are little endian", () => {
  it("encodes and decodes", () => {
    expect(toHex(buildRxAck(0x0102, 3))).toBe("064d060201" + "03");
    const size = toHex(buildTxStart({ xid: 1, kind: Kind.file, format: 0, size: 0x6a, digest: new Uint8Array(8), dest: "A", name: "" }));
    expect(size.slice(14, 22)).toBe("6a000000");
    const sent = parseNodeFrame(fromHex("4d0b8201020003" + "78563412"));
    expect(sent).toEqual({ op: "sent", ref: 0x0201, result: 0, parts: 3, msgId: 0x12345678 });
    const high = parseNodeFrame(fromHex("4d0b820102000" + "3ffffffff"));
    expect(high).toMatchObject({ msgId: 0xffffffff });
  });
});

describe("parser behaviour", () => {
  it("ignores unknown operation, state and kind", () => {
    expect(parseNodeFrame(new Uint8Array(0))).toBeNull();
    expect(parseNodeFrame(fromHex("034d01"))).toBeNull();
    expect(parseNodeFrame(fromHex("4d04" + "90" + "00"))).toBeNull();
    expect(parseNodeFrame(fromHex("4d098434120700108b"))).toBeNull(); // state 7
    expect(parseNodeFrame(fromHex("4d098434120000108b"))).toBeNull(); // state 0
    const offer = "4d23852c0108444b35454e2d39300101a8610000b4a0a1a2a3a4a5a6a705612e6a7067";
    expect(parseNodeFrame(fromHex(offer))).not.toBeNull();
  });

  it("keeps an unknown reason and format", () => {
    expect(parseNodeFrame(fromHex("4d098434120263108b"))).toMatchObject({ reason: 99 });
    expect(parseNodeFrame(fromHex("4d078a03341263"))).toMatchObject({ reason: 99 });
    const offer = fromHex("4d23852c0108444b35454e2d39300101a8610000b4a0a1a2a3a4a5a6a705612e6a7067");
    offer[15] = 77;
    expect(parseNodeFrame(offer)).toMatchObject({ format: 77 });
    offer[14] = 9;
    expect(parseNodeFrame(offer)).toBeNull();
  });

  it("ignores bytes after the length byte", () => {
    const v = fromHex("4d078334121002");
    const padded = new Uint8Array([...Array.from(v), 1, 2, 3]);
    expect(parseNodeFrame(padded)).toEqual(parseNodeFrame(v));
  });

  it("rejects text that is not UTF-8", () => {
    expect(() => parseNodeFrame(fromHex("4d0689" + "02c328"))).toThrow(LinkError);
    expect(() => parseNodeFrame(fromHex("4d0a88" + "02c328aabbcc"))).toThrow(LinkError);
  });

  it("rejects an unknown listen mode", () => {
    const f = fromHex("4d248101051f000000b46009a861000028230000a861000000002c0107444b35454e2d31");
    f[4] = 6;
    expect(() => parseNodeFrame(f)).toThrow(LinkError);
  });

  it("accepts a view with an offset and returns copies", () => {
    const f = fromHex("4d078334121002");
    const backing = new Uint8Array(f.length + 5);
    backing.set(f, 5);
    expect(parseNodeFrame(backing.subarray(5))).toEqual(parseNodeFrame(f));
    const data = fromHex("4d0986" + "2c018a" + "010203");
    const frameData = new Uint8Array(20).fill(0xee);
    frameData.set(data, 4);
    const view = frameData.subarray(4, 4 + data.length);
    const r = parseNodeFrame(view);
    if (r === null || r.op !== "rxData") throw new Error("rxData expected");
    view[6] = 0x55;
    expect(Array.from(r.data)).toEqual([1, 2, 3]);
  });

  it("builders return fresh buffers that do not alias the input", () => {
    const block = new Uint8Array([1, 2, 3]);
    const out = buildTxData(1, 0, block);
    block[0] = 9;
    expect(out[6]).toBe(1);
    expect(out.byteOffset).toBe(0);
    const text = new Uint8Array([97, 98, 99, 100]).subarray(1, 3);
    expect(buildSendText(1, 0, "*", text, 10)[0].slice(-2)).toEqual(new Uint8Array([98, 99]));
  });
});

describe("truncation", () => {
  const outs = vectors.filter((v) => v.dir === "out");

  it("every node frame cut at every length throws LinkError or returns null", () => {
    let cuts = 0;
    for (const v of outs) {
      const full = fromHex(v.hex);
      for (let n = 0; n < full.length; n += 1) {
        const cut = full.slice(0, n);
        let result: NodeFrame | null | "threw" = "threw";
        let other = false;
        try {
          result = parseNodeFrame(cut);
        } catch (e) {
          other = !(e instanceof LinkError);
        }
        expect(other, `${v.name} cut to ${n}`).toBe(false);
        expect(result === "threw" || result === null, `${v.name} cut to ${n} gave data`).toBe(true);
        cuts += 1;
      }
    }
    expect(cuts).toBeGreaterThan(400);
  });

  it("a frame whose length byte is shortened inside its fields throws LinkError", () => {
    for (const v of outs) {
      const full = fromHex(v.hex);
      if (v.name === "RX_DATA" || v.name === "PROOF_RX" || v.name === "KEY_RX") continue; // a shorter rest is still valid
      for (let n = 3; n < full.length; n += 1) {
        const cut = full.slice();
        cut[1] = n;
        expect(outcome(() => parseNodeFrame(cut)), `${v.name} length ${n}`).toBe("link");
      }
    }
  });

  it("random and mutated input raises only LinkError", () => {
    let seed = 12345;
    const rnd = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed >> 8;
    };
    for (let i = 0; i < 3000; i += 1) {
      const v = outs[rnd() % outs.length];
      const b = fromHex(v.hex);
      for (let k = 0; k < 3; k += 1) b[rnd() % b.length] = rnd() & 0xff;
      b[0] = 0x4d;
      expect(outcome(() => parseNodeFrame(b))).not.toBe("other");
    }
  });
});
