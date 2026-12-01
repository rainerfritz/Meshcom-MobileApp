import { describe, it, expect } from "vitest";
import { checkIna226, inaImaxLimit, inaNumText, inaReadings, inaSampleLabel } from "./Ina226";

describe("Ina226", () => {
  it("accepts shunt and imax in range, also with a decimal comma", () => {
    expect(checkIna226("0,1", "0,8")).toMatchObject({ ok: true, shunt: 0.1, imax: 0.8 });
    expect(checkIna226("0.002", "20").ok).toBe(true);
    expect(checkIna226("0.01", "8.18").ok).toBe(true);
    expect(checkIna226("0.499", "0.16").ok).toBe(true);
  });

  it("takes the shunt limits as inclusive, like the firmware", () => {
    expect(checkIna226("0.001", "20").ok).toBe(true);
    expect(checkIna226("0.5", "0.16").ok).toBe(true);
    expect(checkIna226("0.0009", "5").ok).toBe(false);
    expect(checkIna226("0.51", "0.1").ok).toBe(false);
    expect(checkIna226("", "5").ok).toBe(false);
  });

  it("rejects an imax outside 0.01 .. 20 A", () => {
    expect(checkIna226("0.002", "21").ok).toBe(false);
    expect(checkIna226("0.002", "0").ok).toBe(false);
    expect(checkIna226("0.002", "0.009").ok).toBe(false);
    expect(checkIna226("0.002", "-1").ok).toBe(false);
    expect(checkIna226("0.002", "abc").ok).toBe(false);
  });

  it("rejects a pair above 81.9 mV full scale and names the limit", () => {
    const c = checkIna226("0.1", "20");
    expect(c.ok).toBe(false);
    expect(c.error).toContain("0.81 A");
    expect(checkIna226("0.1", "0.81").ok).toBe(true);
    expect(checkIna226("0.1", "0.82").ok).toBe(false);
  });

  it("computes the imax limit in 10 mA steps, 20 A at most", () => {
    expect(inaImaxLimit(0.1)).toBe(0.81);
    expect(inaImaxLimit(0.01)).toBe(8.18);
    expect(inaImaxLimit(0.002)).toBe(20);
    expect(inaImaxLimit(NaN)).toBe(20);
    expect(inaImaxLimit(0.7)).toBe(20);
  });

  it("formats node values without float noise", () => {
    expect(inaNumText(0.10000000149)).toBe("0.1");
    expect(inaNumText(5)).toBe("5");
    expect(inaNumText(undefined)).toBe("");
  });

  it("labels the samples", () => {
    expect(inaSampleLabel(0)).toBe("0 (1 samples)");
    expect(inaSampleLabel(7)).toBe("7 (1024 samples)");
  });

  // P-0391: the node sends VBUS in V, VSHUNT in mV, VAMP in mA and VPOW in mW (as the web UI shows them)
  it("keeps milli units below 1000 and switches to V/A/W with two decimals above", () => {
    expect(inaReadings({ VBUS: 12.214, VSHUNT: 4.1, VAMP: 412.34, VPOW: 999.4 })).toEqual([
      ["VBUS", "12.21 V"],
      ["VSHUNT", "4.10 mV"],
      ["VAMP", "412.3 mA"],
      ["VPOW", "999.4 mW"],
    ]);
    expect(inaReadings({ VBUS: 12.214, VSHUNT: 1250, VAMP: 4114, VPOW: 50225 })).toEqual([
      ["VBUS", "12.21 V"],
      ["VSHUNT", "1.25 V"],
      ["VAMP", "4.11 A"],
      ["VPOW", "50.23 W"],
    ]);
  });

  it("switches at 1000 on the rounded value and handles negative readings", () => {
    expect(inaReadings({ VBUS: 5, VSHUNT: 0, VAMP: 1000, VPOW: 999.96 })[2][1]).toBe("1.00 A");
    expect(inaReadings({ VBUS: 5, VSHUNT: 0, VAMP: 1000, VPOW: 999.96 })[3][1]).toBe("1.00 W");
    expect(inaReadings({ VBUS: 5, VSHUNT: 0, VAMP: -1500, VPOW: 0 })[2][1]).toBe("-1.50 A");
    expect(inaReadings({ VBUS: 5, VSHUNT: 0, VAMP: -250.5, VPOW: 0 })[2][1]).toBe("-250.5 mA");
  });
});
