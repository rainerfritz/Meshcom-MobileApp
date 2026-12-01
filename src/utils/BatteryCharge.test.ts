import { describe, it, expect } from "vitest";
import { chargeInfo } from "./BatteryCharge";

describe("BatteryCharge", () => {
  it("shows nothing when the node did not send IS2", () => {
    expect(chargeInfo({ TYP: "", CHG: "" })).toBeNull();
    expect(chargeInfo({ TYP: "", CHG: "charging", CHGMA: 300 })).toBeNull();
  });

  it("shows the state with the signed current", () => {
    expect(chargeInfo({ TYP: "IS2", CHG: "charging", CHGMA: 312 })).toEqual({ noBattery: false, text: "Charging +312 mA", good: true });
    expect(chargeInfo({ TYP: "IS2", CHG: "discharging", CHGMA: -87 })).toEqual({ noBattery: false, text: "Discharging -87 mA", good: false });
    expect(chargeInfo({ TYP: "IS2", CHG: "full", CHGMA: 0 })).toEqual({ noBattery: false, text: "Full 0 mA", good: true });
  });

  it("leaves the current out where the board can not measure it", () => {
    expect(chargeInfo({ TYP: "IS2", CHG: "charging" })).toEqual({ noBattery: false, text: "Charging", good: true });
    expect(chargeInfo({ TYP: "IS2", CHG: "discharging" })?.text).toBe("Discharging");
  });

  it("flags a node without a battery", () => {
    expect(chargeInfo({ TYP: "IS2", CHG: "no battery" })).toEqual({ noBattery: true, text: "", good: false });
  });

  it("ignores a state it does not know", () => {
    expect(chargeInfo({ TYP: "IS2", CHG: "unknown" })).toBeNull();
    expect(chargeInfo({ TYP: "IS2", CHG: "something new" })).toBeNull();
  });
});
