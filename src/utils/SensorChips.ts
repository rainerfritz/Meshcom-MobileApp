// "Enabled sensors" chips of the Info page, from the SE and S1 registers of the node

import { SensorSettings, SensorSettingsS1, WxData } from "./AppInterfaces";
import { quantityFailed, Q_PRES, Q_WIND } from "./SensorValid";

// "missing" = switched on, but the node did not find the sensor
export type SensorState = "off" | "on" | "missing";

export interface SensorChip {
  label: string,
  state: SensorState
}

// found = undefined: the node has no found flag for this sensor, so only on / off
export const sensorState = (enabled: boolean | undefined, found?: boolean): SensorState => {
  if (!enabled) return "off";
  return found === false ? "missing" : "on";
};

// wx = the W message: its VBAD mask marks a switched-on LPS33 / anemometer that delivers nothing (those two have no found flag)
export const sensorChips = (se: SensorSettings, s1: SensorSettingsS1, wx?: Pick<WxData, "VOK" | "VBAD">): SensorChip[] => {
  // LPS33 shares the pressure with the BMx sensors: only without another one a bad pressure proves the LPS33
  const otherPress = se.BME || se.BMP || se.BMP3 || se["680"];
  const lpsFound = wx && se.LPS33 && !otherPress && quantityFailed(wx, Q_PRES) ? false : undefined;
  const windFound = wx && quantityFailed(wx, Q_WIND) ? false : undefined;
  const chips: SensorChip[] = [
    // BME280 and BMP280 share one found flag
    { label: "BME280", state: sensorState(se.BME, se.BMXF) },
    { label: "BMP280", state: sensorState(se.BMP, se.BMXF) },
    { label: "BMP390", state: sensorState(se.BMP3, se.BMP3F) },
    { label: "BME680", state: sensorState(se["680"], se["680F"]) },
    { label: "MCU811", state: sensorState(se["811"], se["811F"]) },
    { label: "LPS", state: sensorState(se.LPS33, lpsFound) },
    { label: "OneWire", state: sensorState(se.OW, se.OWF) },
    { label: "AHT-20", state: sensorState(se.AHT, se.AHTF) },
    { label: "SHT21", state: sensorState(s1.SHT, s1.SHTF) },
    // "226" is the setting, INA226 repeats the found flag. Without "226" only INA226 is there
    { label: "INA226", state: sensorState(s1["226"] ?? s1.INA226, s1["226F"]) },
  ];
  // UV and wind only if the node sends them (ESP32). The anemometer has no found flag
  if (s1.UV !== undefined) chips.push({ label: "UV", state: sensorState(s1.UV, s1.UVF) });
  if (s1.WIND !== undefined) chips.push({ label: "Wind", state: sensorState(s1.WIND, windFound) });
  return chips;
};
