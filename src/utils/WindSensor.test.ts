import { describe, it, expect } from "vitest";
import { parseWindPin } from "./WindSensor";

describe("WindSensor", () => {
  it("accepts whole pin numbers 0 .. 48", () => {
    expect(parseWindPin("0")).toBe(0);
    expect(parseWindPin(" 25 ")).toBe(25);
    expect(parseWindPin("48")).toBe(48);
  });

  it("rejects everything else", () => {
    for (const t of ["", "49", "-1", "2.5", "2,5", "1e1", "abc", "100"]) {
      expect(parseWindPin(t)).toBeNull();
    }
  });
});
