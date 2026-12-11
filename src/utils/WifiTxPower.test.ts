import { describe, it, expect } from "vitest";
import { hasWifi, wifiTxPowerCmd, wifiTxPowerOption, WIFI_TXPOWER_OPTIONS } from "./WifiTxPower";

// radio steps of esp_wifi_set_max_tx_power(), unit 0.25 dBm, lower bound of each range
const radioDbm = (dbm: number) => [80, 72, 66, 60, 56, 52, 44, 34, 28, 20, 8].find((s) => s <= dbm * 4)! / 4;

describe("WifiTxPower", () => {
  it("labels each entry with the power the radio uses for the sent value", () => {
    for (const o of WIFI_TXPOWER_OPTIONS) {
      // the radio steps 8, 20, 28, 34 ... are 2, 5, 7, 8.5 ... dBm
      expect(o.label).toBe(radioDbm(o.dbm) + " dBm");
    }
  });

  it("maps every value the node accepts to the entry with the same radio power", () => {
    for (let v = 2; v <= 20; v++) {
      expect(radioDbm(wifiTxPowerOption(v)!)).toBe(radioDbm(v));
    }
  });

  it("selects nothing without a usable value", () => {
    expect(wifiTxPowerOption(undefined)).toBeUndefined();
    expect(wifiTxPowerOption(0)).toBeUndefined();
    expect(wifiTxPowerOption(60)).toBeUndefined();
  });

  it("knows the boards without WiFi", () => {
    expect([7, 9, 54, 62].map(hasWifi)).toEqual([false, false, false, false]);
    expect(hasWifi(43)).toBe(true);
  });

  it("builds the node command", () => {
    expect(wifiTxPowerCmd(9)).toBe("--wifitxpower 9");
  });
});
