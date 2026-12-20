import { describe, expect, it } from "vitest";
import { splitSn2 } from "./NodeSettingsS2";

describe("splitSn2", () => {
  it("puts each key into the store it belongs to", () => {
    const parts = splitSn2({ TYP: "SN2", GWS: "DE", BLED: true, CHGLED: false, BLEDS: true, LEDNF: "", NCON: false, KISS: 5, BEEP: true, POSPRE: 2 });
    expect(parts.sn).toEqual({ GWS: "DE", BLED: true, CHGLED: false });
    expect(parts.s1).toEqual({ NCON: false, KISS: 5, BLEDS: true, LEDNF: "", BEEP: true, POSPRE: 2 });
  });

  it("leaves out keys the node did not send", () => {
    const parts = splitSn2({ TYP: "SN2", GWS: "" });
    expect(parts.sn).toEqual({ GWS: "" });
    expect(parts.s1).toEqual({});
    expect("BEEP" in parts.s1).toBe(false);
  });
});
