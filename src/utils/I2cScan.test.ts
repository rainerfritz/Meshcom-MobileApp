import { describe, it, expect } from "vitest";
import { formatI2cScan } from "./I2cScan";

describe("formatI2cScan", () => {
  it("puts every device on its own line", () => {
    expect(formatI2cScan("[I2C-0]...start[I2C-0]...0x34 AXP192/2101[I2C-0]...0x3C OLED SH1106 0x04"))
      .toBe("Bus 0\n0x34  AXP192/2101\n0x3C  OLED SH1106 0x04");
  });

  it("accepts line breaks and separates two buses", () => {
    expect(formatI2cScan("[I2C-0]...start\n[I2C-0]...0x3C OLED\n[I2C-1]...start\n[I2C-1]...0x34 \n"))
      .toBe("Bus 0\n0x3C  OLED\n\nBus 1\n0x34");
  });

  it("names an empty bus", () => {
    expect(formatI2cScan("[I2C-0]...start[I2C-1]...start[I2C-1]...0x34 AXP192/2101"))
      .toBe("Bus 0\nno devices\n\nBus 1\n0x34  AXP192/2101");
  });

  it("reports a scan without any device", () => {
    expect(formatI2cScan("[I2C-0]...start[I2C-X]...no devices found")).toBe("no devices found");
  });

  it("keeps unknown text as it is", () => {
    expect(formatI2cScan("not available")).toBe("not available");
  });
});
