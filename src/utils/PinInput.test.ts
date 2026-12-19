import { describe, it, expect } from "vitest";
import { parsePin } from "./PinInput";

describe("parsePin", () => {
  it("takes whole numbers in range, pin 0 included", () => {
    expect(parsePin("0", 60)).toBe(0);
    expect(parsePin("05", 60)).toBe(5);
    expect(parsePin(" 12 ", 60)).toBe(12);
    expect(parsePin(7, 60)).toBe(7);
    expect(parsePin("60", 60)).toBe(60);
  });
  it("refuses empty, decimal, text, sign and out of range", () => {
    for (const t of ["", "  ", "1.5", "1,5", "abc", "-1", "+3", "61", "100", "1e1", null, undefined]) expect(parsePin(t, 60)).toBeNull();
  });
});
