// The table was made with the code of the firmware (ltPlan and ltBuildPart of src/long_text.h); McApp tests with the same one.
import { describe, expect, it } from "vitest";
import { parseText } from "./rawText";
import { isNodeCut, partBudgets } from "./splitRule";
import type { Piece } from "./splitRule";
import vectors from "./testdata/split_vectors.json";

const pieces = (parts: string[], first = 500): Piece[] =>
  parts.map((s, i) => { const p = parseText(s); return { msgId: first + i, priority: p.priority, text: p.text }; });
const renumber = (texts: string[], marker = ""): string[] => texts.map((t, i) => `${marker}(${i + 1}/${texts.length}) ${t}`);

describe("cut of a long text", () => {
  it.each(vectors.map((v, i) => [i, v.budget, v] as const))("case %d of the firmware, %d bytes per part", (_i, budget, v) => {
    expect(partBudgets(v.sender, v.dest)).toContain(budget);
    expect(isNodeCut(pieces(v.parts), v.sender, v.dest)).toBe(true);
  });

  it("no cut of a text that fits into one message", () => {
    expect(isNodeCut(pieces(renumber(["Do not ", "evacuate"])), "OE1ABC-1", "9999")).toBe(false);
  });

  it("no cut that a node makes for another callsign or destination only", () => {
    const text = ["Bridge at the mill is closed and the water is rising fast, stay where you are. Until further notice please do not ", "evacuate the school building, wait for the fire brigade and keep the radio on."];
    expect(isNodeCut(pieces(renumber(text, "[EMCOM] ")), "OE1ABC-1", "9999")).toBe(false); // the mark would stand at "evacuate"
  });

  it("no cut at another place than the last one that fits", () => {
    for (const v of vectors) {
      const all = pieces(v.parts).map((p) => p.text);
      const words = (all[1] as string).split(" ");
      if (words.length < 4) continue;
      const marker = /^\[EMCOM!?\] /.exec(v.parts[0] as string)?.[0] ?? "";
      const moved = [`${words.slice(2).join(" ")}`]; // the second part starts two words later, the first one ends in the middle
      const broken = [(all[0] as string).slice(0, 30), (all[0] as string).slice(30) + words.slice(0, 2).join(" ") + " ", ...moved, ...all.slice(2)];
      expect(isNodeCut(pieces(renumber(broken, marker)), v.sender, v.dest)).toBe(false);
    }
  });

  it("all parts carry the same marker and come from the same node", () => {
    const good = vectors.find((v) => (v.parts[0] as string).startsWith("[EMCOM] ")) as (typeof vectors)[number];
    const cut = (q: Piece[]): boolean => isNodeCut(q, good.sender, good.dest);
    const p = pieces(good.parts);
    expect(cut(p)).toBe(true);
    expect(cut(p.map((x, i) => (i === 1 ? { ...x, priority: 2 as const } : x)))).toBe(false);
    expect(cut(p.map((x, i) => (i === 1 ? { ...x, msgId: x.msgId + 0x1000 } : x)))).toBe(false);
    expect(cut(p.map((x, i) => (i === 1 ? { ...x, msgId: x.msgId | 0xc00 } : x)))).toBe(true); // a retry copy
  });
});
