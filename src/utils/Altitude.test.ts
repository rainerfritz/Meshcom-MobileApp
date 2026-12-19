import { describe, it, expect } from "vitest";
import { altFieldText, altInfoText, parseAltInput } from "./Altitude";

describe("Altitude", () => {
  it("shows -1 (not set) as an empty field and 'not set'", () => {
    expect(altFieldText(-1)).toBe("");
    expect(altInfoText(-1)).toBe("not set");
    expect(altFieldText(undefined)).toBe("");
    expect(altInfoText(NaN)).toBe("not set");
  });

  it("shows 0 and negative altitudes as real values", () => {
    expect(altFieldText(0)).toBe("0");
    expect(altInfoText(0)).toBe("0 m");
    expect(altFieldText(-430)).toBe("-430");
    expect(altInfoText(161)).toBe("161 m");
  });

  it("parses whole metres from -1000 to 40000, empty = not set", () => {
    expect(parseAltInput("")).toBe(-1);
    expect(parseAltInput("  ")).toBe(-1);
    expect(parseAltInput("161")).toBe(161);
    expect(parseAltInput(" -430 ")).toBe(-430);
    expect(parseAltInput("-1000")).toBe(-1000);
    expect(parseAltInput("40000")).toBe(40000);
    expect(parseAltInput("0")).toBe(0);
  });

  it("rejects everything else", () => {
    for (const t of ["-1001", "40001", "12.5", "12,5", "abc", "1e3", "--5", "+5"]) {
      expect(parseAltInput(t)).toBeNull();
    }
  });
});
