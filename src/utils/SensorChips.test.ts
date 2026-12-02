import { describe, it, expect } from "vitest";
import { sensorChips, sensorState } from "./SensorChips";
import { SensorSettings, SensorSettingsS1 } from "./AppInterfaces";

const se: SensorSettings = {
  TYP: "SE", BME: false, BMP: false, BMP3: false, BMP3F: false, AHT: false, AHTF: false, BMXF: false,
  "680": false, "680F": false, "811": false, "811F": false, SS: false, LPS33: false, OW: false, OWPIN: 0, OWF: false, USERPIN: 0
};
// what an nRF52 node without INA226 sends
const s1: SensorSettingsS1 = { TYP: "S1", SHT: false, SHTF: false } as SensorSettingsS1;

const state = (chips: ReturnType<typeof sensorChips>, label: string) => chips.find(c => c.label === label)?.state;

describe("SensorChips", () => {
  it("is off, on or missing", () => {
    expect(sensorState(false, true)).toBe("off");
    expect(sensorState(undefined)).toBe("off");
    expect(sensorState(true, true)).toBe("on");
    expect(sensorState(true, false)).toBe("missing");
    expect(sensorState(true)).toBe("on");
  });

  it("marks enabled sensors the node did not find", () => {
    const chips = sensorChips({ ...se, BME: true, "680": true, "680F": true, OW: true, AHT: true, LPS33: true }, s1);
    expect(state(chips, "BME280")).toBe("missing");
    expect(state(chips, "BMP280")).toBe("off");
    expect(state(chips, "BME680")).toBe("on");
    expect(state(chips, "OneWire")).toBe("missing");
    expect(state(chips, "AHT-20")).toBe("missing");
    expect(state(chips, "LPS")).toBe("on");
  });

  it("shows SHT21 from the S1 register", () => {
    expect(state(sensorChips(se, s1), "SHT21")).toBe("off");
    expect(state(sensorChips(se, { ...s1, SHT: true, SHTF: false }), "SHT21")).toBe("missing");
    expect(state(sensorChips(se, { ...s1, SHT: true, SHTF: true }), "SHT21")).toBe("on");
  });

  it("takes the INA226 setting, not only whether it was found", () => {
    expect(state(sensorChips(se, { ...s1, "226": true, "226F": false, INA226: false }), "INA226")).toBe("missing");
    expect(state(sensorChips(se, { ...s1, "226": true, "226F": true, INA226: true }), "INA226")).toBe("on");
    expect(state(sensorChips(se, { ...s1, "226": false, "226F": false, INA226: false }), "INA226")).toBe("off");
    expect(state(sensorChips(se, s1), "INA226")).toBe("off");
  });

  it("lists UV and wind only if the node sends them", () => {
    expect(sensorChips(se, s1).map(c => c.label)).not.toContain("UV");
    expect(sensorChips(se, s1).map(c => c.label)).not.toContain("Wind");
    const chips = sensorChips(se, { ...s1, UV: true, UVF: false, WIND: true, WINDP: 0 });
    expect(state(chips, "UV")).toBe("missing");
    expect(state(chips, "Wind")).toBe("on");
  });
});
