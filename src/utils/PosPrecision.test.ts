import { describe, it, expect } from "vitest";
import { POSPRE_OPTIONS, posPrecOption, posPrecCmd } from "./PosPrecision";

describe("PosPrecision", () => {
  it("has the five firmware steps in enum order", () => {
    expect(POSPRE_OPTIONS.map((o) => o.value)).toEqual([0, 1, 2, 3, 4]);
    expect(POSPRE_OPTIONS.map((o) => o.name)).toEqual(["exact", "0.01", "0.1", "1", "10"]);
  });

  it("builds the --posprec command from the enum value", () => {
    expect(posPrecCmd(0)).toBe("--posprec exact");
    expect(posPrecCmd(2)).toBe("--posprec 0.1");
    expect(posPrecCmd(4)).toBe("--posprec 10");
    expect(posPrecCmd(5)).toBeNull();
    expect(posPrecCmd(-1)).toBeNull();
  });

  it("treats a missing or unknown POSPRE as exact", () => {
    expect(posPrecOption(3).name).toBe("1");
    expect(posPrecOption(undefined).value).toBe(0);
    expect(posPrecOption(9).value).toBe(0);
  });
});
