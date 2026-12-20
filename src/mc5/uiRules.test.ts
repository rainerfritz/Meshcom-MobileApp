import { describe, expect, it } from "vitest";
import { channelOfText, durationText, mimeOf, objectPeer, sizeText, textDest } from "./uiRules";

describe("uiRules", () => {
  it("duration over a direct link", () => {
    expect([600, 2_880, 5_000, 10_000, 25_000].map(durationText)).toEqual(["about 20 s", "about 1 min", "about 2 min", "about 3 min", "about 8 min"]);
  });
  it("size", () => { expect([999, 1_000, 9_940].map(sizeText)).toEqual(["999 B", "1.0 kB", "9.9 kB"]); });
  it("an object goes to one station only", () => {
    expect([" dk5en-98 ", "OE1KBC", "OE3XYZ-12", "2E0ABC"].map(objectPeer)).toEqual(["DK5EN-98", "OE1KBC", "OE3XYZ-12", "2E0ABC"]);
    for (const bad of ["", null, undefined, "*", "262", "ALL", "DK5EN-", "DK5 EN", "DK5EN,X", "DK5EN-123", "ABCDEFGHI1-10"]) expect(objectPeer(bad)).toBeNull();
  });
  it("texts and their chat", () => {
    expect(textDest("")).toBe("*");
    expect(["*", "262", "DK5EN-1"].map((dst) => channelOfText({ dst }))).toEqual(["ALL", "262", "DM"]);
  });
  it("only an image gets an image type", () => {
    expect(mimeOf({ kind: 1, format: 2 })).toBe("image/webp");
    expect(mimeOf({ kind: 3, format: 1 })).toBe("application/octet-stream");
    expect(mimeOf({ kind: 1, format: 99 })).toBe("application/octet-stream");
  });
});
