import { describe, it, expect } from "vitest";
import { quantityState, quantityFailed, Q_TEMP, Q_ALT, Q_INA226, Q_WIND } from "./SensorValid";
import { sensorChips } from "./SensorChips";
import { SensorSettings, SensorSettingsS1 } from "./AppInterfaces";

describe("SensorValid", () => {
  it("is unknown without both masks (older firmware)", () => {
    expect(quantityState({}, Q_TEMP)).toBe("unknown");
    expect(quantityState({ VOK: 1 }, Q_TEMP)).toBe("unknown");
    expect(quantityState({ VBAD: 1 }, Q_TEMP)).toBe("unknown");
    expect(quantityState({ VOK: null, VBAD: null }, Q_TEMP)).toBe("unknown");
    expect(quantityState({ VOK: "1", VBAD: 0 }, Q_TEMP)).toBe("unknown");
    expect(quantityState({ VOK: 1.5, VBAD: 0 }, Q_TEMP)).toBe("unknown");
    expect(quantityState({ VOK: -1, VBAD: 0 }, Q_TEMP)).toBe("unknown");
  });

  it("reads the bit of each quantity", () => {
    const wx = { VOK: 1 | (1 << 8), VBAD: 1 << 10 };
    expect(quantityState(wx, Q_TEMP)).toBe("value");
    expect(quantityState(wx, Q_INA226)).toBe("value");
    expect(quantityState(wx, Q_WIND)).toBe("failed");
    expect(quantityState(wx, Q_ALT)).toBe("none");
    expect(quantityFailed(wx, Q_WIND)).toBe(true);
    expect(quantityFailed(wx, Q_TEMP)).toBe(false);
  });

  it("treats 0 / 0 as none, not as unknown", () => {
    expect(quantityState({ VOK: 0, VBAD: 0 }, Q_TEMP)).toBe("none");
  });

  it("shows no number for a bit in both masks", () => {
    expect(quantityState({ VOK: 1, VBAD: 1 }, Q_TEMP)).toBe("failed");
  });
});

describe("chips with VBAD", () => {
  const se: SensorSettings = {
    TYP: "SE", BME: false, BMP: false, BMP3: false, BMP3F: false, AHT: false, AHTF: false, BMXF: false,
    "680": false, "680F": false, "811": false, "811F": false, SS: false, LPS33: true, OW: false, OWPIN: 0, OWF: false, USERPIN: 0
  };
  const s1 = { TYP: "S1", SHT: false, SHTF: false, WIND: true } as SensorSettingsS1;
  const state = (chips: ReturnType<typeof sensorChips>, label: string) => chips.find(c => c.label === label)?.state;

  it("marks a bad wind sensor and a bad LPS33 as missing", () => {
    const chips = sensorChips(se, s1, { VOK: 0, VBAD: (1 << 3) | (1 << 10) });
    expect(state(chips, "LPS")).toBe("missing");
    expect(state(chips, "Wind")).toBe("missing");
  });

  it("does not guess: no mask, valid mask, or another pressure sensor", () => {
    expect(state(sensorChips(se, s1), "LPS")).toBe("on");
    expect(state(sensorChips(se, s1, { VOK: (1 << 3) | (1 << 10), VBAD: 0 }), "Wind")).toBe("on");
    expect(state(sensorChips({ ...se, BME: true }, s1, { VOK: 0, VBAD: 1 << 3 }), "LPS")).toBe("on");
    expect(state(sensorChips(se, s1, {}), "Wind")).toBe("on");
  });
});
