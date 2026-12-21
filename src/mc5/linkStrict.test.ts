// Strictness of the link codec: text that is not plain, frames that are too short, hard limits.
import { describe, expect, it } from "vitest";
import { LinkError, buildSendText, buildTxStart, parseNodeFrame } from "./link";
import { Kind } from "./types";

const fromHex = (h: string): Uint8Array => {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const digest = new Uint8Array(8);
const tx = (o: Partial<Parameters<typeof buildTxStart>[0]> = {}): Uint8Array =>
  buildTxStart({ xid: 1, kind: Kind.image, format: 1, size: 1, digest, dest: "DK5EN-1", name: "a.jpg", ...o });

describe("texts from the node", () => {
  it("keeps a leading byte order mark", () => {
    const f = parseNodeFrame(fromHex("4d0888" + "04efbbbf41"));
    expect(f).toEqual({ op: "proofRx", sender: "\ufeffA", body: new Uint8Array(0) });
  });

  it("rejects a text with a zero byte, in every str field", () => {
    expect(() => parseNodeFrame(fromHex("4d0888" + "03410042"))).toThrow(LinkError);
    expect(() => parseNodeFrame(fromHex("4d0989" + "0100"))).toThrow(LinkError);
    const state = fromHex("4d248101051f000000b46009a861000028230000a861000000002c0107444b35454e2d31");
    state[state.length - 1] = 0;
    expect(() => parseNodeFrame(state)).toThrow(LinkError);
    // RX_OFFER: xid, sender, kind, format, size, block length, digest, name
    const offer = (name: string): Uint8Array => {
      const fields = "0100" + "0141" + "01" + "01" + "01000000" + "b4" + "00".repeat(8) + name;
      return fromHex("4d" + (3 + fields.length / 2).toString(16).padStart(2, "0") + "85" + fields);
    };
    expect(parseNodeFrame(offer("0162"))).not.toBeNull();
    expect(() => parseNodeFrame(offer("0100"))).toThrow(LinkError);
  });

  it("rejects a frame length below 3 for every operation, known or not", () => {
    for (const op of ["ff", "88", "8a"]) {
      for (const len of ["00", "01", "02"]) expect(() => parseNodeFrame(fromHex("4d" + len + op))).toThrow(LinkError);
    }
    expect(() => parseNodeFrame(fromHex("4d"))).toThrow(LinkError);
    expect(parseNodeFrame(fromHex("4d03ff"))).toBeNull();
  });
});

describe("texts for the node", () => {
  const lone = ["\ud800", "a\udc00b", "x\ud83d", "\ud83dx"];

  it("rejects lone surrogates in name, destination and text instead of replacing them", () => {
    for (const s of lone) {
      expect(() => tx({ name: s }), JSON.stringify(s)).toThrow(LinkError);
      expect(() => tx({ dest: s }), JSON.stringify(s)).toThrow(LinkError);
      expect(() => buildSendText(1, 0, s, "abc", 2400), JSON.stringify(s)).toThrow(LinkError);
      expect(() => buildSendText(1, 0, "*", s, 2400), JSON.stringify(s)).toThrow(LinkError);
    }
    expect(() => tx({ name: "\ud83d\ude00" })).not.toThrow(); // a real pair is fine
    expect(() => buildSendText(1, 0, "*", "\ud83d\ude00", 2400)).not.toThrow();
  });

  it("rejects NUL and control characters in a SEND_TEXT destination", () => {
    for (const d of ["A\u0000B", "\u0000", "A\nB", "A\tB", "A\u007fB", "A\u0085B"]) {
      expect(() => buildSendText(1, 0, d, "abc", 2400), JSON.stringify(d)).toThrow(LinkError);
    }
    expect(() => buildSendText(1, 0, "DK5EN-1", "abc", 2400)).not.toThrow();
    expect(() => buildSendText(1, 0, "262", "abc", 2400)).not.toThrow();
  });

  it("rejects NUL and DEL in a TX_START destination and name", () => {
    for (const bad of ["A\u0000B", "\u0000", "A\u007fB"]) {
      expect(() => tx({ dest: bad }), JSON.stringify(bad)).toThrow(LinkError);
      expect(() => tx({ name: bad }), JSON.stringify(bad)).toThrow(LinkError);
    }
  });

  it("sends 128 pieces and no more", () => {
    const room = 244 - (3 + 2 + 1 + 1 + 1 + 1); // destination "*"
    expect(buildSendText(1, 0, "*", new Uint8Array(128 * room).fill(97), 1_000_000)).toHaveLength(128);
    expect(() => buildSendText(1, 0, "*", new Uint8Array(128 * room + 1).fill(97), 1_000_000)).toThrow(LinkError);
  });
});
