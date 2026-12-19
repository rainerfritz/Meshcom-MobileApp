import { describe, it, expect } from "vitest";
import { parseWindPin, parseWindCal, fmtWindCal } from "./WindSensor";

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

  it("accepts a calibration of 0.1 .. 100 km/h per Hz, comma or dot", () => {
    expect(parseWindCal("2.4")).toBe(2.4);
    expect(parseWindCal(" 2,4 ")).toBe(2.4);
    expect(parseWindCal("0.1")).toBe(0.1);
    expect(parseWindCal("100")).toBe(100);
    expect(parseWindCal("3")).toBe(3);
  });

  it("rejects a calibration out of range or malformed", () => {
    for (const t of ["", "0", "0.09", "100.01", "101", "-1", "2.345", "1e1", "abc", "2.4.1", ".5"]) {
      expect(parseWindCal(t)).toBeNull();
    }
  });

  it("shows the calibration of the node with at most 2 decimals", () => {
    expect(fmtWindCal(2.4000001)).toBe("2.4");
    expect(fmtWindCal(0.1)).toBe("0.1");
    expect(fmtWindCal(12.345)).toBe("12.35");
    expect(fmtWindCal(undefined)).toBe("");
    expect(fmtWindCal(NaN)).toBe("");
  });
});
